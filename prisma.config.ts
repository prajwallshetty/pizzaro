import { defineConfig } from 'prisma/config'

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  // Only needed by the commands that touch a database; "generate" works without it.
  datasource: { url: process.env.DATABASE_URL ?? '' },
})
