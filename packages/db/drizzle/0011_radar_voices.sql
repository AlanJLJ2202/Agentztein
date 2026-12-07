CREATE TABLE "app"."radar_voices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"feed_url" text NOT NULL,
	"home_url" text,
	"role" text DEFAULT '' NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "radar_voices_user_feed" ON "app"."radar_voices" USING btree ("user_id","feed_url");--> statement-breakpoint
CREATE INDEX "radar_voices_user" ON "app"."radar_voices" USING btree ("user_id");
