import path from 'node:path'

/** Where this computer keeps its own files. */
export const dataDir = () => path.resolve(/*turbopackIgnore: true*/ process.env.POS_DATA_DIR || 'data')
