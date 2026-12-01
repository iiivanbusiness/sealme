import { navGroupsFor } from "@/lib/nav-config";

// Canned Q&A for the FAQ chat widget (see FaqChatWidget.tsx). No AI call,
// no cost: this is a static lookup the user clicks through. Answers are
// grounded in what the app actually does; keep this file in sync with real
// behavior instead of writing aspirational copy.

export type FaqQuestion = {
  question: string;
  answer: string;
  // Prices and buying: never in the Mac or iPhone app, since Apple doesn't
  // allow pointing to purchases outside the App Store there.
  webOnly?: boolean;
};

export type FaqCategory = {
  id: string;
  label: string;
  // The label in the Mac and iPhone apps, when it differs.
  appLabel?: string;
  questions: FaqQuestion[];
  // Only for workspaces with Leads turned on (prospecting).
  prospecting?: boolean;
};

// inApp: the Mac or iPhone app, where the webOnly questions are left out
// (and a topic left with none).
export function faqCategoriesFor(prospecting: boolean, { inApp = false }: { inApp?: boolean } = {}): FaqCategory[] {
  const categories = FAQ_CATEGORIES.filter((c) => prospecting || !c.prospecting);
  if (!inApp) return categories;
  return categories
    .map((c) => ({ ...c, label: c.appLabel ?? c.label, questions: c.questions.filter((q) => !q.webOnly) }))
    .filter((c) => c.questions.length > 0);
}

// Flattened into plain text and used as the grounding facts for the
// freeform AI support chat's system prompt (see support-chat/route.ts):
// one source of truth for what the product actually does, instead of
// letting the model guess at features.
// Where things actually are in the app, so the AI chat can answer
// navigation questions ("where do I connect Salesforce", "where are my
// deals") without needing any account data. This is app structure, not
// account content, so it stays fine under the no-account-access rule.
export function appNavigationText({ inApp = false }: { inApp?: boolean } = {}): string {
  const sections = navGroupsFor({ admin: false, manager: true, members: 2 })
    .flatMap((g) => g.items)
    .filter((item) => item.href !== "/settings" && item.href !== "/feedback")
    .map((item) => `${item.label} (${item.href})`)
    .join(", ");
  return (
    `The icon strip on the far left has the sections: ${sections} (Team only for managers, once the workspace has two or more people). Below them: + to start or upload a call, notifications, Feedback, Settings and Sign out. ` +
    "Next to the strip, the dark menu shows the pages of the section you're in, a search for leads, contracts and pages (Cmd+K or Ctrl+K), and your recent leads by company; managers also see this month's call minutes there. The << button folds the menu away and >> brings it back. " +
    "On a phone, the bottom bar has the main screens and More opens the same menu.\n\n" +
    "Dashboard: the button to start or upload a call at the top right, four numbers for the last 30 days (calls, proposals sent, contracts signed, value signed), calls a day, this month's calendar and your next steps. See all on Next steps opens the whole list (/today): what needs you, your Reminders (the to-do list) and what's waiting on an answer.\n\n" +
    "Calendar (/calendar): your Google Calendar meetings and ones you add by hand, each with Start call, which opens with the person filled in. Nothing records a meeting on its own: you start the recording in the desktop app, or upload or paste the call afterwards.\n\n" +
    "Start a call (/deals/new): who the call is with, what SealMe makes (notes always; tick Proposal or Contract for those too), then upload the recording or paste the transcript. " +
    "Recording on this computer? Record it in the desktop app from the same page. Every call lands on the client's lead.\n\n" +
    "Leads: every person or company you talk to, with Active, Clients, Inactive and All tabs, search and filters. Import a list (paste, CSV or Excel), + Add lead and Trash are in the ... menu at the top. " +
    "Open a lead to see each call with its notes, proposal and contract, and how to reach them. A new call goes on a lead from Start a call. A lead becomes a client when a contract is signed.\n\n" +
    "Team (managers only, once the workspace has two or more people): each rep's tasks, calls and results, and moving tasks between reps.\n\n" +
    "Analytics (on the computer): calls, proposals sent and viewed, contracts sent and signed, the value signed and the days from the first call to the signature, for the last 30 days, 90 days or 12 months, as your own numbers, or the whole team's with each person's for anyone who can see every deal.\n\n" +
    "Templates: Templates in the icon strip, where you create, upload and edit the templates proposals and contracts are made from.\n\n" +
    "Everything below lives on the Settings page (Settings near the bottom of the icon strip), as separate sections you scroll through:\n" +
    "- Workspace name and logo\n" +
    (inApp
      ? "- Plan (for people who manage the workspace): this month's call minutes\n"
      : "- Plan (for people who manage the workspace): the plan, this month's call minutes, and asking for Starter, Pro or extra minutes\n") +
    "- Team: see who's in the workspace, invite teammates, pick each one's role and team\n" +
    "- Integrations, each its own section with a Connect button: HubSpot, GoHighLevel, DocuSign, Salesforce\n" +
    "- Bulk import: bring clients and deals in from a CSV\n" +
    "- API & webhooks: generate API keys, set up webhook endpoints\n" +
    "- Notification toggles: email me when signed, auto-remind clients, signing/reminder timing\n" +
    "- Your name, two-factor authentication and Delete account\n" +
    "- Advanced: one closed section at the bottom of Settings that opens with one tap. Inside: Roles & permissions, Teams, " +
    "Review chains (who approves contracts), Approval backups, Access & provisioning (sign-in domain: restrict sign-ups to an email domain, and SCIM), " +
    "Single sign-on (OIDC), Slack, and Sending domain (verify your own domain so contracts go out as you). A link straight to one of these opens Advanced on its own.\n\n" +
    "To connect or check HubSpot, Salesforce, GoHighLevel or DocuSign: go to Settings and find its section in the main part, it shows Connect " +
    "if not linked yet, or who it's connected as if it already is. Slack is the same, under Settings > Advanced."
  );
}

export function faqKnowledgeText(prospecting = false, { inApp = false }: { inApp?: boolean } = {}): string {
  return faqCategoriesFor(prospecting, { inApp }).map(
    (category) =>
      `## ${category.label}\n` +
      category.questions.map((q) => `Q: ${q.question}\nA: ${q.answer}`).join("\n\n")
  ).join("\n\n");
}

export const FAQ_CATEGORIES: FaqCategory[] = [
  {
    id: "today",
    label: "Leads and your day",
    prospecting: true,
    questions: [
      {
        question: "Where do I see what I have to do today?",
        answer:
          "On the Dashboard. Next steps has the few things to do first, and the calendar next to it has your meetings, each with Start call. See all on Next steps opens the whole list: Needs you has what's waiting on you (proposals with no answer for 5 days, contracts to finish and send, calls that need a name, approvals) and your Reminders (the to-do list, with your next call, the rest of your day and what's late). Waiting on an answer lists every proposal and contract out with a client, with how many days it's been.",
      },
      {
        question: "How do I get leads into SealMe?",
        answer:
          "Go to Leads, open the ... menu at the top and click Import a list. Paste rows from Excel or Google Sheets, or upload a CSV or Excel file; Apollo and Clay columns are recognized on their own. A lead with the same email, phone or CRM ID is updated instead of added twice. You can also pick + Add lead from the same menu, or bring leads in from HubSpot or Salesforce under Lead import in that CRM's card in Settings.",
      },
      {
        question: "How do I give leads to my reps?",
        answer:
          "On Leads, select the leads and click Assign, then pick who, the day, an optional time, priority and a note. Or use Hand out leads in Reminders on Next steps (See all on the Dashboard) to give a rep the next free leads as cold calls for today or tomorrow in one step. The Owner and roles with Manage team & roles can hand out work.",
      },
      {
        question: "Can I get my tasks by email?",
        answer: "Yes. SealMe can email you the day's list every morning. Tick Email me this list every morning at the bottom of Reminders on Next steps (See all on the Dashboard).",
      },
      {
        question: "How do I see how my team is doing?",
        answer:
          "Managers can switch Reminders on Next steps (See all on the Dashboard) to Team: one line per rep with their to-dos done today and who's behind. The Team page, in the icon strip, has more detail and lets you move tasks from one rep to another.",
      },
      {
        question: "When does a lead become a client?",
        answer:
          "When a contract made for that lead is signed. The lead moves to the Clients tab on Leads, and every later call, proposal and contract stays on the same lead.",
      },
    ],
  },
  {
    id: "calls-with-leads",
    label: "Calls with leads",
    prospecting: true,
    questions: [
      {
        question: "How do I get a call into SealMe?",
        answer:
          "Record it with the SealMe desktop app while the call runs on your computer (Zoom, Meet, Teams or any other app), or record a meeting in the room with the SealMe iPhone app. You can also upload a recording or paste a transcript on Start a call afterwards. Every call lands on the client's lead.",
      },
      {
        question: "Can SealMe call a lead for me?",
        answer:
          "No, SealMe doesn't place phone calls. Call the way you already do: when the call is on your computer the desktop app records it, and you can always upload the recording or paste the transcript after. Calls your team logs from its own dialer can come in through the API (API & webhooks in Settings).",
      },
      {
        question: "What happens after the call?",
        answer:
          "SealMe transcribes the call and writes notes on the lead: a summary, interest, objections and the next step. That's all it makes by itself. When you need a proposal or a contract, click Create proposal or Create contract under the call on the lead's page, and SealMe drafts it from the call for you to review; nothing goes to the client on its own. If HubSpot or Salesforce is connected, the lead's status and a call summary are added there too.",
      },
      {
        question: "Why wasn't my call written up?",
        answer:
          "Calls shorter than 30 seconds, calls where nothing was said and voicemails (only one voice on the recording) are skipped. The reason shows next to the call on the Calls page, under History.",
      },
      {
        question: "What is the Calls page for?",
        answer:
          "It lists calls that need a look, for example one SealMe couldn't match to a lead. Open it from Check calls in Next steps on the Dashboard. Pick the lead and click Process, or Discard to delete it. Calls nobody processes are deleted after 24 hours.",
      },
    ],
  },
  {
    id: "recording",
    label: "Recording calls",
    questions: [
      {
        question: "How does SealMe record a call?",
        answer:
          "Locally, with the SealMe desktop app on your computer. It captures your microphone and system audio, so it works with any call platform, Zoom, Meet, Teams, Discord, since nothing joins the call as a visible participant. For a meeting in the room, the SealMe iPhone app records it. You can also upload a recording or paste a transcript afterwards. SealMe doesn't place phone calls itself.",
      },
      {
        question: "Does the other person need to install anything?",
        answer: "No. Only you, as the person running the call, need the SealMe desktop app, or the iPhone app for a meeting in the room.",
      },
      {
        question: "What happens if my internet drops mid-call?",
        answer:
          "The recording is saved locally and uploaded in the background in short chunks, about once a minute, so a brief connection drop doesn't lose what was already captured.",
      },
      {
        question: "Do I need to tell the other person I'm recording?",
        answer:
          "In most places, yes, the other party needs to know a call is being recorded. SealMe doesn't join the call, so that notice is on you to give at the start of the call.",
      },
    ],
  },
  {
    id: "ai-contracts",
    label: "AI and contracts",
    questions: [
      {
        question: "How does SealMe build a contract from a call?",
        answer:
          "AI reads the call transcript and fills in the client, service, price, and other terms into your contract template automatically.",
      },
      {
        question: "What if the AI gets a detail wrong?",
        answer: "Every field can be edited by hand before you send anything. AI fills it in, you confirm it.",
      },
      {
        question: "Can I skip the call and just paste a transcript?",
        answer: "Yes, or you can enter the deal details manually with no call or transcript at all.",
      },
    ],
  },
  {
    id: "approvals",
    label: "Team approvals",
    questions: [
      {
        question: "Who needs to approve a contract before it goes to the client?",
        answer:
          "Whoever you put in the approval chain for that team or deal size, set up under Review chains in Settings > Advanced. A contract can require one person's approval or several, in order.",
      },
      {
        question: "What if the approver is out of office?",
        answer: "You can assign them a backup teammate who takes over their approvals while they're away, under Approval backups in Settings > Advanced.",
      },
    ],
  },
  {
    id: "signing",
    label: "Signing",
    questions: [
      {
        question: "How does the client sign the contract?",
        answer: "Through SealMe's built-in signing flow, or through your own DocuSign account if you connect one in Settings.",
      },
      {
        question: "What happens once a contract is signed?",
        answer:
          "The deal status becomes Signed, your team is notified by email or Slack, and this is also the last time SealMe syncs that deal to your CRM.",
      },
    ],
  },
  {
    id: "crm",
    label: "CRM integrations",
    questions: [
      {
        question: "Does every call sync to Salesforce or HubSpot in real time?",
        answer:
          "No, not while the call is happening. Syncing happens at three points: when the deal is created, when it clears approval, and when it's signed.",
      },
      {
        question: "What happens in the CRM after a contract is signed?",
        answer:
          "Nothing further from SealMe's side. The client becomes a Closed Won opportunity, and any tracking after that point is up to your CRM, not SealMe.",
      },
      {
        question: "Is the sync two-way?",
        answer:
          "Deals go one way, from SealMe to Salesforce or HubSpot, and SealMe stays the source of truth until signing. If Leads is turned on for your workspace, contacts can also come in from your CRM as leads, set up under Lead import in that CRM's card in Settings.",
      },
    ],
  },
  {
    id: "notifications",
    label: "Notifications",
    questions: [
      {
        question: "How do I know when a contract is signed?",
        answer: "By email, if you've turned that on in Settings, and by Slack if you've connected a Slack channel in Settings > Advanced.",
      },
      {
        question: "What is auto-remind?",
        answer:
          "A setting in Settings, off until someone turns it on. When it's on, a client who hasn't signed a contract sent with SealMe's sign link gets one reminder after the number of days set there. DocuSign sends its own reminders, and a proposal never gets one by itself.",
      },
      {
        question: "Does SealMe remind a client about a proposal?",
        answer:
          "Only when you click. A proposal with no answer for 5 days (no call with them and nothing newer sent) shows in Next steps on the Dashboard with Remind. One click emails the client a short note with the link to the proposal, from the same address the proposal came from. It works once every 5 days at most, and nothing goes out on its own. If the client has no email on file, you get Copy link instead to send it yourself.",
      },
    ],
  },
  {
    id: "billing",
    label: "Pricing",
    appLabel: "Usage",
    questions: [
      {
        question: "Does SealMe cost anything?",
        webOnly: true,
        answer:
          "SealMe has monthly plans priced by call minutes: Starter is 300 minutes a month for $27.99, and Pro is 1,000 minutes a month for $89.99. " +
          "Workspaces without a paid plan are on Free, with 300 minutes a month. " +
          "Need more? Extra minutes are $0.09 each, any time, and are added to the current month. Minutes are the length of your calls; notes, proposals and contracts are all included. " +
          "Whoever manages your workspace sees the plan and this month's minutes under Settings > Plan. Going over never blocks a call: you just get a heads-up.",
      },
      {
        question: "What counts as a minute?",
        answer:
          "The length of each call, rounded up to the next whole minute, so a 4 minute 10 second call counts as 5 minutes. " +
          "A pasted transcript counts by how long it is, about a minute for every 1,000 characters. Minutes start over on the 1st of each month.",
      },
      {
        question: "Is there a limit on this chat?",
        answer: "Each workspace has a monthly allowance of AI chat messages that resets on the 1st. You can always reach a person at ivan@sealme.net.",
      },
    ],
  },
  {
    id: "privacy",
    label: "Security and privacy",
    questions: [
      {
        question: "Is my data used to train AI models?",
        answer:
          "No. Anthropic and Deepgram process call audio and transcripts under contract with SealMe, and they're not permitted to use that data to train their own models unless you explicitly opt in.",
      },
      {
        question: "How long is raw call audio kept?",
        answer:
          "Only as long as needed to transcribe it and extract the deal terms. After that it's deleted or reduced to a text transcript, unless you've configured a longer retention period.",
      },
      {
        question: "Is two-factor authentication available?",
        answer: "Yes, you can turn it on in Settings.",
      },
    ],
  },
  {
    id: "account",
    label: "Account and team",
    questions: [
      {
        question: "How do I invite a teammate?",
        answer: "Go to Settings, Team, and send an invite. They get an email with a link to add their name and set a password; if their address is a Google account they can also sign in with Google on the web. The desktop and iPhone apps use email and password, and Forgot password sets one.",
      },
      {
        question: "Can I restrict who signs up?",
        answer: "Yes, you can restrict invites and sign-ups to a specific email domain in Settings > Advanced, under Access & provisioning.",
      },
    ],
  },
];
