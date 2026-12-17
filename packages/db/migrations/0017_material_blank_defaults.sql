ALTER TABLE "materials" ALTER COLUMN "tons_per_brass_milli" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "materials" ALTER COLUMN "hsn" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "materials" ALTER COLUMN "hsn" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "trip_items" ALTER COLUMN "hsn" DROP NOT NULL;