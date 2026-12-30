/** The whole program runs on a server on the internet, with the database in the cloud. */
// Vercel is always online, so it needs no setting.
export const isOnline = () => process.env.POS_ONLINE === '1' || !!process.env.VERCEL
