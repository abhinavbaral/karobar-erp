// Where pop-up forms (create godown, new vendor…) open. In the web app that is <body>; inside the desktop app
// OG's screens live in a styled box, so their pop-ups open in its own layer (#og-portal) and keep OG's look.
export const portalRoot = () => (typeof document !== 'undefined' && document.getElementById('og-portal')) || document.body
