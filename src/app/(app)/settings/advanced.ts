// Settings > Advanced: the enterprise sections most workspaces never open
// (roles, teams, review chains, approval backups, SCIM, single sign-on,
// Slack, the sending domain) sit in one closed section at the bottom of
// Settings, so the everyday ones come first. Nothing in it was removed.

// It starts open when the page came back about something inside it: Slack
// just connected, a Slack connect error, or a problem with the sign-up email
// domain under Access & provisioning. The only other errors this page gets
// come from connecting DocuSign or Salesforce, which stay outside Advanced.
export function advancedOpenByDefault({ error, slackConnected }: { error?: string; slackConnected?: string }): boolean {
  if (slackConnected) return true;
  if (!error) return false;
  return !/^(docusign|salesforce)_/.test(error);
}

// The line under "Advanced": what's inside for this person, since a rep
// without admin rights only gets some of it.
export function advancedHint(sections: { label: string; shown: boolean }[]): string {
  const labels = sections.filter((s) => s.shown).map((s) => s.label);
  if (labels.length === 0) return "";
  const text = labels.join(", ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}
