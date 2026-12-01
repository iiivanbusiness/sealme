import { Suspense } from "react";
import { cookies } from "next/headers";
import { auth, signOut } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { requireWorkspace } from "@/lib/workspace";
import { currentUserWithRole } from "@/lib/permissions";
import { isAdminEmail } from "@/lib/admin";
import { navGroupsFor, mobilePrimaryItems, searchPagesFor } from "@/lib/nav-config";
import { isPhoneApp } from "@/lib/phone-app-server";
import { avatarOf } from "@/lib/avatar";
import { getUnreadNotifications } from "@/app/(app)/notifications/actions";
import EmailVerifyBanner from "./EmailVerifyBanner";
import TimezoneSync from "./TimezoneSync";
import AiDisclosureModal from "./AiDisclosureModal";
import FaqChatWidget from "./FaqChatWidget";
import GuideTip from "./GuideTip";
import RecordingBanner from "./RecordingBanner";
import AppFooter from "./AppFooter";
import ShellFrame from "./shell/ShellFrame";
import { DOCK_COOKIE } from "./shell/dock-cookie";
import { NotificationsProvider } from "./shell/NotificationBell";
import { LiveCallProvider } from "./shell/LiveCall";
import Rail from "./shell/Rail";
import Dock from "./shell/Dock";
import TopBar from "./shell/TopBar";
import { PhoneHeader, TabBar } from "./shell/PhoneChrome";
import s from "./shell/shell.module.css";

// The signed-in app's frame (the approved violet design): the icon rail and
// the dark menu (the dock) on the left, the top bar over the page, and on a
// phone a header, a tab bar and the menu as a drawer. Who sees what comes
// from navGroupsFor; the dock's counts, recent leads and minutes are
// fetched by the client from /api/shell, since this layout isn't rendered
// again when you move between pages.
export default async function AppShell({ children }: { children: React.ReactNode }) {
  const [workspace, session, phone, cookieStore] = await Promise.all([requireWorkspace(), auth(), isPhoneApp(), cookies()]);
  const user = await currentUserWithRole().catch(() => null);
  const role = user?.role;
  const manager = Boolean(role?.canManageTeam);
  const isAdmin = isAdminEmail(session?.user?.email);

  // How many people are in the workspace, for whether Team is in the menu.
  // Only someone who'd see it needs the count.
  const [{ unreadCount, items: notificationItems }, members] = await Promise.all([
    getUnreadNotifications(),
    manager ? prisma.user.count({ where: { workspaceId: workspace.id, deactivatedAt: null } }) : Promise.resolve(0),
  ]);

  const groups = navGroupsFor({ admin: isAdmin, manager, members, phone });
  const items = groups.flatMap((g) => g.items);
  const mobileItems = mobilePrimaryItems(groups, { phone });
  const canManageTemplates = Boolean(role?.canManageTemplates);
  const pages = searchPagesFor({ groups, phone, canManageTemplates });
  // Minutes are for whoever pays for them, on the website (as on the
  // Dashboard and in Settings).
  const showPlan = !phone && Boolean(role?.canManageWorkspace);
  const dockClosed = cookieStore.get(DOCK_COOKIE)?.value === "closed";

  const userName = user?.name?.trim() || session?.user?.name?.trim() || user?.email || session?.user?.email || "You";
  const userAvatar = avatarOf(userName, user?.id ?? userName);
  const workspaceAvatar = avatarOf(workspace.name);

  async function signOutAction() {
    "use server";
    await signOut({ redirectTo: "/login" });
  }

  return (
    <ShellFrame initialDockClosed={dockClosed}>
      <NotificationsProvider initialUnreadCount={unreadCount} initialItems={notificationItems}>
        <LiveCallProvider>
          <Rail items={items} signOut={signOutAction} />
          <Dock
            items={items}
            pages={pages}
            phone={phone}
            canManageTemplates={canManageTemplates}
            members={manager ? members : null}
            workspaceName={workspace.name}
            workspaceInitials={workspaceAvatar.initials}
            showPlan={showPlan}
            signOut={signOutAction}
          />

          <div className={s.column}>
            <PhoneHeader />
            <TopBar
              items={items}
              phone={phone}
              canManageTemplates={canManageTemplates}
              members={manager ? members : null}
              showPlan={showPlan}
              user={{ name: userName, initials: userAvatar.initials, color: userAvatar.color }}
            />

            <div className={s.banners}>
              {phone && <RecordingBanner />}
              {/* Its own lookup, so it streams in rather than holding up the frame. */}
              <Suspense fallback={null}>
                <EmailVerifyBanner />
              </Suspense>
            </div>

            <main className={s.main}>
              <Suspense fallback={null}>
                <GuideTip />
              </Suspense>
              {children}
            </main>
            {/* The website's footer; the iPhone app goes without. */}
            {!phone && <AppFooter />}
          </div>

          <TabBar items={mobileItems} allHrefs={items.map((i) => i.href)} />

          {user && <AiDisclosureModal show={!user.aiDisclosureAcknowledgedAt} />}
          <TimezoneSync stored={user?.timezone ?? null} />

          {/* Over the content on a phone screen; the app has Feedback in the menu. */}
          {!phone && <FaqChatWidget prospecting />}
        </LiveCallProvider>
      </NotificationsProvider>
    </ShellFrame>
  );
}
