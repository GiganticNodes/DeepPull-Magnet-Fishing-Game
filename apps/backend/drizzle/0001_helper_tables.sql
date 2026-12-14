CREATE TABLE "game_events" (
	"chain_id" integer NOT NULL,
	"game" text NOT NULL,
	"block_number" bigint NOT NULL,
	"log_index" integer NOT NULL,
	"tx_hash" text NOT NULL,
	"block_time" timestamp with time zone NOT NULL,
	"event_name" text NOT NULL,
	"player" text,
	"args" jsonb NOT NULL,
	CONSTRAINT "game_events_pkey" PRIMARY KEY("chain_id","game","block_number","log_index"),
	CONSTRAINT "game_events_game_check" CHECK ("game_events"."game" ~ '^0x[0-9a-f]{40}$'),
	CONSTRAINT "game_events_tx_hash_check" CHECK ("game_events"."tx_hash" ~ '^0x[0-9a-f]{64}$'),
	CONSTRAINT "game_events_player_check" CHECK ("game_events"."player" is null or "game_events"."player" ~ '^0x[0-9a-f]{40}$'),
	CONSTRAINT "game_events_args_check" CHECK (jsonb_typeof("game_events"."args") = 'object')
);
--> statement-breakpoint
ALTER TABLE "game_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "heartbeat" (
	"id" integer PRIMARY KEY NOT NULL,
	"touched_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "heartbeat_single_row_check" CHECK ("heartbeat"."id" = 1)
);
--> statement-breakpoint
ALTER TABLE "heartbeat" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "index_cursor" (
	"chain_id" integer NOT NULL,
	"game" text NOT NULL,
	"from_block" bigint NOT NULL,
	"last_block" bigint NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "index_cursor_pkey" PRIMARY KEY("chain_id","game"),
	CONSTRAINT "index_cursor_game_check" CHECK ("index_cursor"."game" ~ '^0x[0-9a-f]{40}$'),
	CONSTRAINT "index_cursor_range_check" CHECK ("index_cursor"."last_block" >= "index_cursor"."from_block" - 1)
);
--> statement-breakpoint
ALTER TABLE "index_cursor" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "player_prefs" (
	"wallet" text NOT NULL,
	"chain_id" integer NOT NULL,
	"game" text NOT NULL,
	"kind" text NOT NULL,
	"data" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "player_prefs_pkey" PRIMARY KEY("wallet","chain_id","game","kind"),
	CONSTRAINT "player_prefs_wallet_check" CHECK ("player_prefs"."wallet" ~ '^0x[0-9a-f]{40}$'),
	CONSTRAINT "player_prefs_kind_check" CHECK ("player_prefs"."kind" in ('settings', 'tutorial', 'travel_posts', 'wildlife')),
	CONSTRAINT "player_prefs_scope_check" CHECK (("player_prefs"."chain_id" = 0 and "player_prefs"."game" = '') or ("player_prefs"."chain_id" > 0 and "player_prefs"."game" ~ '^0x[0-9a-f]{40}$')),
	CONSTRAINT "player_prefs_data_check" CHECK (pg_column_size("player_prefs"."data") <= 262144)
);
--> statement-breakpoint
ALTER TABLE "player_prefs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "sealed_cache" (
	"wallet" text NOT NULL,
	"chain_id" integer NOT NULL,
	"game" text NOT NULL,
	"kind" text NOT NULL,
	"iv" text NOT NULL,
	"ciphertext" text NOT NULL,
	"version" integer NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sealed_cache_pkey" PRIMARY KEY("wallet","chain_id","game","kind"),
	CONSTRAINT "sealed_cache_wallet_check" CHECK ("sealed_cache"."wallet" ~ '^0x[0-9a-f]{40}$'),
	CONSTRAINT "sealed_cache_game_check" CHECK ("sealed_cache"."game" ~ '^0x[0-9a-f]{40}$'),
	CONSTRAINT "sealed_cache_kind_check" CHECK ("sealed_cache"."kind" in ('handles')),
	CONSTRAINT "sealed_cache_ciphertext_check" CHECK (length("sealed_cache"."ciphertext") <= 4194304)
);
--> statement-breakpoint
ALTER TABLE "sealed_cache" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE INDEX "game_events_event_idx" ON "game_events" USING btree ("chain_id","game","event_name","block_number");--> statement-breakpoint
CREATE INDEX "game_events_player_idx" ON "game_events" USING btree ("chain_id","game","player","block_number");--> statement-breakpoint
CREATE POLICY "game_events_select_all" ON "game_events" AS PERMISSIVE FOR SELECT TO "anon", "authenticated" USING (true);--> statement-breakpoint
CREATE POLICY "index_cursor_select_all" ON "index_cursor" AS PERMISSIVE FOR SELECT TO "anon", "authenticated" USING (true);--> statement-breakpoint
CREATE POLICY "player_prefs_select_own" ON "player_prefs" AS PERMISSIVE FOR SELECT TO "authenticated" USING (wallet = (select public.request_wallet()));--> statement-breakpoint
CREATE POLICY "player_prefs_insert_own" ON "player_prefs" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK (wallet = (select public.request_wallet()));--> statement-breakpoint
CREATE POLICY "player_prefs_update_own" ON "player_prefs" AS PERMISSIVE FOR UPDATE TO "authenticated" USING (wallet = (select public.request_wallet())) WITH CHECK (wallet = (select public.request_wallet()));--> statement-breakpoint
CREATE POLICY "player_prefs_delete_own" ON "player_prefs" AS PERMISSIVE FOR DELETE TO "authenticated" USING (wallet = (select public.request_wallet()));--> statement-breakpoint
CREATE POLICY "sealed_cache_select_own" ON "sealed_cache" AS PERMISSIVE FOR SELECT TO "authenticated" USING (wallet = (select public.request_wallet()));--> statement-breakpoint
CREATE POLICY "sealed_cache_insert_own" ON "sealed_cache" AS PERMISSIVE FOR INSERT TO "authenticated" WITH CHECK (wallet = (select public.request_wallet()));--> statement-breakpoint
CREATE POLICY "sealed_cache_update_own" ON "sealed_cache" AS PERMISSIVE FOR UPDATE TO "authenticated" USING (wallet = (select public.request_wallet())) WITH CHECK (wallet = (select public.request_wallet()));--> statement-breakpoint
CREATE POLICY "sealed_cache_delete_own" ON "sealed_cache" AS PERMISSIVE FOR DELETE TO "authenticated" USING (wallet = (select public.request_wallet()));