import { notFound, redirect } from "next/navigation";
import { prisma } from "@/lib/db";
import { auth } from "@/lib/auth";
import { proposalPath } from "@/lib/document-links";
import { dispatchWebhookEvent } from "@/lib/webhooks";
import { readContractText } from "@/lib/contract-snapshot";
import { clauseNumbers } from "@/lib/contract";
import { signContract, requestClauseChange } from "./actions";
import BrandLogo from "@/components/BrandLogo";
import SignForm from "@/components/SignForm";
import ClauseChangeForm from "@/components/ClauseChangeForm";
import DownloadContractButton from "@/components/DownloadContractButton";
import LocalDateTime from "@/components/LocalDateTime";
import { canCommentOnClauses, signable, signPageMessage, signPageState } from "./sign-state";

export default async function SignPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ feedbackSent?: string }> }) {
  const { id } = await params;
  const { feedbackSent } = await searchParams;
  const contract = await prisma.contract.findUnique({
    where: { id },
    include: { deal: { include: { client: true, fields: true, workspace: true } }, template: true, signers: { orderBy: { order: "asc" } } },
  });
  if (!contract) notFound();
  // A proposal is read on its own page, which has nothing to sign and keeps
  // its own record of the client opening it.
  if (contract.deal.kind === "proposal") redirect(proposalPath(contract.id));
  // The rep took it back: the client reads why, not the document (the PDF
  // route gives nobody outside the team a document in the trash either),
  // and opening it doesn't count as Viewed.
  if (contract.deal.trashedAt) {
    const message = signPageMessage(signPageState(signable(contract)), contract.deal.workspace.name);
    return (
      <SignShell workspace={contract.deal.workspace}>
        <div className="card px-6 py-10 text-center text-[14px] leading-relaxed">{message}</div>
      </SignShell>
    );
  }
  // What the client was sent, never the deal's terms or template as they are now.
  const agreement = await readContractText(contract);
  if (!agreement) notFound();
  const numbers = clauseNumbers(agreement.clauses);

  // Only the client's open counts: the rep checking their own link, or a
  // version that isn't out with the client, doesn't make it Viewed (the
  // proposal page goes by the same rule). updateMany so two tabs opening at
  // once announce it only once.
  if (!contract.viewedAt && (contract.status === "sent" || contract.status === "partially_signed")) {
    const session = await auth();
    if (session?.user?.workspaceId !== contract.deal.workspaceId) {
      const viewedAt = new Date();
      const first = await prisma.contract.updateMany({ where: { id: contract.id, viewedAt: null }, data: { viewedAt } });
      if (first.count === 1) {
        await dispatchWebhookEvent(contract.deal.workspaceId, "contract.viewed", { dealId: contract.dealId, contractId: contract.id, clientName: contract.deal.client.name, viewedAt: viewedAt.toISOString() });
      }
    }
  }

  // The client is the only signer whose page this is — "signed" here means
  // the CLIENT'S OWN part is done, whether or not counter-signers still
  // need to act (partially_signed) or everyone's fully done (signed).
  const state = signPageState(contract);
  const clientSigned = state === "signed";
  const canComment = canCommentOnClauses(contract);
  const notice = clientSigned ? null : signPageMessage(state, contract.deal.workspace.name);

  return (
    <SignShell workspace={contract.deal.workspace}>
      {feedbackSent && (
        <div className="chip chip-success mb-6 w-full justify-start px-4 py-3 text-[13.5px]">
          ✓ Thanks. Your feedback was sent. We&apos;ll follow up.
        </div>
      )}
      {notice && (
        <div className="chip chip-warn mb-6 w-full justify-start whitespace-normal px-4 py-3 text-[13.5px]">
          {notice}
        </div>
      )}
      {clientSigned && (
        <div className="mb-6 flex flex-col gap-3">
          <div className="chip chip-success px-4 py-3 text-[13.5px]">
            ✓ Signed by {contract.signerName}{contract.signedAt && <> on <LocalDateTime iso={contract.signedAt.toISOString()} options={{ year: "numeric", month: "numeric", day: "numeric" }} /></>}
          </div>
          {contract.signatureImage && (
            <div className="card inline-block w-fit px-4 py-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={contract.signatureImage} alt={`${contract.signerName}'s signature`} style={{ height: 60 }} />
            </div>
          )}
          {contract.status === "partially_signed" && contract.signers.length > 0 && (
            <div className="card px-4 py-3 text-[13px]" style={{ color: "var(--ink-muted)" }}>
              Waiting on {contract.signers.filter((s) => s.status === "pending").map((s) => `${s.name} (${s.role})`).join(", ")} before this is fully complete.
            </div>
          )}
        </div>
      )}

      <div className="card px-5 py-7 md:px-[46px] md:py-[42px]">
        <div className="mb-1.5 text-[22px] font-medium" style={{ letterSpacing: "-0.6px" }}>{agreement.templateName}</div>
        <div className="mb-7 border-b pb-[22px] text-[13.5px]" style={{ color: "var(--ink-muted)", borderColor: "var(--hairline-soft)" }}>
          Between {agreement.agencyName} and {agreement.clientName}
        </div>
        {agreement.clauses.map((clause, i) => (
          <div key={`${i}-${clause.title}`} className="mb-5 max-w-[64ch]">
            <h3 className="mb-1.5 flex gap-2 text-[14px] font-semibold">
              {numbers[i] && <span className="font-mono-tab font-normal" style={{ color: "var(--ink-muted)" }}>{numbers[i]}</span>}
              {clause.title}
            </h3>
            <p className="whitespace-pre-line text-[14px] leading-relaxed" style={{ color: "var(--ink-muted)" }}>{clause.body}</p>
            {canComment && (
              <details className="mt-2">
                <summary className="cursor-pointer text-[12px] font-medium" style={{ color: "var(--accent-blue)" }}>
                  Request a change to this clause
                </summary>
                <ClauseChangeForm contractId={contract.id} clauseTitle={clause.title} requestChangeAction={requestClauseChange} />
              </details>
            )}
          </div>
        ))}
      </div>

      {state === "open" ? (
        <div className="card mt-5 p-6">
          <h2 className="mb-1 text-[16px] font-medium">Review &amp; sign</h2>
          <p className="mb-4 text-[13px]" style={{ color: "var(--ink-muted)" }}>
            Draw your signature below and click Sign to complete this agreement.
          </p>
          <SignForm contractId={contract.id} signAction={signContract} />
        </div>
      ) : clientSigned ? (
        <div className="mt-5 text-center text-[12px]" style={{ color: "var(--ink-muted)" }}>
          This agreement was signed electronically
          {contract.signedAt && <> on <LocalDateTime iso={contract.signedAt.toISOString()} options={{ year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }} /></>}.
        </div>
      ) : null}

      <DownloadContractButton contractId={contract.id} className="btn btn-secondary mt-5 w-full justify-center" />
    </SignShell>
  );
}

// The workspace's header over the page's content.
function SignShell({ workspace, children }: { workspace: { name: string; logoImage: string | null }; children: React.ReactNode }) {
  return (
    <div className="sm-theme min-h-screen" style={{ background: "var(--canvas)" }}>
      <header className="border-b px-6 py-4" style={{ borderColor: "var(--hairline)" }}>
        <div className="mx-auto flex max-w-[720px] items-center gap-2.5">
          {workspace.logoImage ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={workspace.logoImage} alt={workspace.name} style={{ height: 28, maxWidth: 160, objectFit: "contain" }} />
          ) : (
            <>
              <div
                className="flex h-[30px] w-[30px] items-center justify-center rounded-[9px] font-display text-[14px] font-semibold"
                style={{ background: "var(--primary)", color: "var(--on-primary)" }}
              >
                {workspace.name.trim().charAt(0).toUpperCase() || "S"}
              </div>
              <span className="text-[14px] font-medium">{workspace.name}</span>
            </>
          )}
          <span style={{ color: "var(--ink-muted)" }}>·</span>
          <span className="text-[12.5px]" style={{ color: "var(--ink-muted)" }}>via</span>
          <BrandLogo height={13} className="opacity-70" />
        </div>
      </header>

      <main className="mx-auto max-w-[720px] px-6 py-10">{children}</main>
    </div>
  );
}
