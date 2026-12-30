/** The whole program runs on a server on the internet, with the database in the cloud. */
export const isOnline = () => process.env.POS_ONLINE === '1'
