-- CreateTable
CREATE TABLE "ref_counters" (
    "prefix" VARCHAR(8) NOT NULL,
    "value" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "ref_counters_pkey" PRIMARY KEY ("prefix")
);
