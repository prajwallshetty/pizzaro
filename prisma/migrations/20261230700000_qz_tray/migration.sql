-- A browser with QZ Tray is a print device like the print agent.
ALTER TABLE "PrintDevice" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'agent', ADD COLUMN "ready" BOOLEAN NOT NULL DEFAULT true;

-- Signs what QZ Tray is asked to do. One row, made when QZ Tray is first used.
CREATE TABLE "SigningKey" (
    "id" INTEGER NOT NULL,
    "privateKey" TEXT NOT NULL,
    "certificate" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SigningKey_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "SigningKey_one" CHECK ("id" = 1)
);
