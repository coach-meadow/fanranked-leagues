-- Every table a new baseball site needs, as one file: the database after migration 0154, with no football tables and no rows.
-- Run it through `npx tsx server/scripts/buildNewDatabase.ts`, which adds later migrations and locks the tables; never on
-- a database that already has tables. New migrations do not change this file: they run after it, in order.
-- Made with pg_dump from 2026-08-15_full_schema.sql plus every migration up to 0154, football tables dropped.

CREATE TABLE public.ad_spend_daily (
    id bigint NOT NULL,
    day date NOT NULL,
    platform character varying(16) NOT NULL,
    campaign character varying(200) NOT NULL,
    ad_id character varying(64),
    spend numeric(10,2) NOT NULL,
    impressions integer,
    clicks integer,
    platform_conversions integer,
    platform_purchases integer,
    note text,
    created_by character varying(64),
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);

CREATE SEQUENCE public.ad_spend_daily_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.ad_spend_daily_id_seq OWNED BY public.ad_spend_daily.id;

CREATE TABLE public.admin_audit_log (
    id bigint NOT NULL,
    at timestamp with time zone DEFAULT now() NOT NULL,
    actor_email text,
    action text NOT NULL,
    target_type text,
    target_id text,
    summary text,
    details jsonb
);

CREATE SEQUENCE public.admin_audit_log_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.admin_audit_log_id_seq OWNED BY public.admin_audit_log.id;

CREATE TABLE public.admin_job_runs (
    id bigint NOT NULL,
    job text NOT NULL,
    trigger text DEFAULT 'schedule'::text NOT NULL,
    started_at timestamp with time zone NOT NULL,
    finished_at timestamp with time zone,
    duration_ms integer,
    ok boolean,
    error text,
    attempts integer DEFAULT 1 NOT NULL
);

CREATE SEQUENCE public.admin_job_runs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.admin_job_runs_id_seq OWNED BY public.admin_job_runs.id;

CREATE TABLE public.admin_mrr_daily (
    day date NOT NULL,
    mrr numeric(10,2) NOT NULL,
    paying integer NOT NULL,
    trialing integer NOT NULL,
    yearly integer NOT NULL,
    monthly integer NOT NULL,
    comped integer NOT NULL,
    cancelling integer NOT NULL,
    captured_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.admin_subscription_events (
    id bigint NOT NULL,
    stripe_event_id text NOT NULL,
    event_type text NOT NULL,
    kind text NOT NULL,
    user_id text,
    subscription_id text,
    status text,
    amount numeric(10,2),
    plan_interval text,
    occurred_at timestamp with time zone NOT NULL,
    received_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE SEQUENCE public.admin_subscription_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.admin_subscription_events_id_seq OWNED BY public.admin_subscription_events.id;

CREATE TABLE public.aging_curves (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    player_type character varying(10) NOT NULL,
    "position" character varying(10),
    stat character varying(30) NOT NULL,
    age integer NOT NULL,
    adjustment real NOT NULL,
    sample_size integer,
    source character varying(50) DEFAULT 'internal'::character varying,
    updated_at timestamp without time zone DEFAULT now()
);

CREATE TABLE public.app_channel_daily (
    day date NOT NULL,
    channel character varying(24) NOT NULL,
    metric character varying(32) NOT NULL,
    value integer DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.app_first_sign_ins (
    user_id character varying(64) NOT NULL,
    platform character varying(10) NOT NULL,
    first_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.archetype_assignments (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    player_id character varying NOT NULL,
    season integer NOT NULL,
    player_type character varying(10) NOT NULL,
    archetype_id integer NOT NULL,
    archetype_name character varying(50) NOT NULL,
    archetype_confidence real,
    feature_vector jsonb,
    created_at timestamp without time zone DEFAULT now()
);

CREATE TABLE public.archetype_centroids (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    player_type character varying(10) NOT NULL,
    archetype_id integer NOT NULL,
    archetype_name character varying(50) NOT NULL,
    centroid jsonb NOT NULL,
    sample_size integer,
    season integer NOT NULL,
    model_version character varying(20) NOT NULL,
    created_at timestamp without time zone DEFAULT now()
);

CREATE TABLE public.article_comments (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    slug character varying(500) NOT NULL,
    user_id character varying NOT NULL,
    parent_id character varying,
    body text NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    deleted_at timestamp without time zone
);

CREATE TABLE public.article_statuses (
    slug character varying(500) NOT NULL,
    status character varying(20) NOT NULL,
    og_style character varying(20),
    og_image_data text,
    content text,
    updated_at timestamp without time zone DEFAULT now(),
    og_focal_x integer,
    og_focal_y integer
);

CREATE TABLE public.article_views (
    id integer NOT NULL,
    slug character varying(500) NOT NULL,
    viewed_at timestamp without time zone DEFAULT now() NOT NULL,
    referrer character varying(2000),
    user_agent character varying(2000)
);

CREATE SEQUENCE public.article_views_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.article_views_id_seq OWNED BY public.article_views.id;

CREATE TABLE public.backtest_results (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    engine_version character varying(30) NOT NULL,
    config_snapshot_id character varying,
    protocol character varying(20) NOT NULL,
    season integer NOT NULL,
    cohort character varying(30) DEFAULT 'all'::character varying NOT NULL,
    system character varying(30) NOT NULL,
    player_type character varying(10) NOT NULL,
    score real NOT NULL,
    detail jsonb,
    players_scored integer,
    created_at timestamp without time zone DEFAULT now()
);

CREATE TABLE public.blurb_images (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    content_type character varying(100) NOT NULL,
    byte_size integer NOT NULL,
    data bytea NOT NULL,
    created_by character varying(255),
    created_at timestamp without time zone DEFAULT now()
);

CREATE TABLE public.bug_report_images (
    id integer NOT NULL,
    report_id integer NOT NULL,
    "position" smallint NOT NULL,
    content_type character varying(16) NOT NULL,
    byte_size integer NOT NULL,
    data bytea NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE SEQUENCE public.bug_report_images_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.bug_report_images_id_seq OWNED BY public.bug_report_images.id;

CREATE TABLE public.bug_reports (
    id integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    user_id character varying(64),
    reporter_email character varying(254),
    page_url text NOT NULL,
    page_title text DEFAULT ''::text NOT NULL,
    description text NOT NULL,
    context jsonb DEFAULT '{}'::jsonb NOT NULL,
    status character varying(16) DEFAULT 'new'::character varying NOT NULL,
    triage jsonb,
    issue_number integer,
    pr_number integer,
    agent_note text,
    events jsonb DEFAULT '[]'::jsonb NOT NULL,
    agent_started_at timestamp with time zone,
    reporter_told_at timestamp with time zone
);

CREATE SEQUENCE public.bug_reports_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.bug_reports_id_seq OWNED BY public.bug_reports.id;

CREATE TABLE public.cbs_user_secrets (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    user_id character varying NOT NULL,
    access_token text NOT NULL,
    created_at timestamp without time zone DEFAULT now(),
    updated_at timestamp without time zone DEFAULT now()
);

CREATE TABLE public.checkout_attempts (
    session_id character varying(255) NOT NULL,
    user_id character varying(64),
    vid character varying(64),
    event_id character varying(255) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    completed_at timestamp with time zone,
    subscription_id character varying(255),
    plan character varying(20),
    value numeric(10,2),
    currency character varying(3),
    event_source_url text,
    ip character varying(64),
    user_agent text,
    fbp text,
    fbc text,
    rdt_uuid text,
    rdt_cid text,
    ttp text,
    ttclid text,
    gclid text,
    gbraid text,
    wbraid text,
    gpc boolean DEFAULT false NOT NULL,
    opted_out boolean DEFAULT false NOT NULL,
    app_view boolean DEFAULT false NOT NULL
);

CREATE TABLE public.community_trade_players (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    trade_id character varying NOT NULL,
    player_id character varying NOT NULL,
    side character varying(1) NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL
);

CREATE TABLE public.community_trade_votes (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    trade_id character varying NOT NULL,
    user_id character varying NOT NULL,
    side character varying(1) NOT NULL,
    created_at timestamp without time zone DEFAULT now()
);

CREATE TABLE public.community_trades (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    user_id character varying,
    title character varying(255),
    notes text,
    is_active boolean DEFAULT true NOT NULL,
    total_votes integer DEFAULT 0 NOT NULL,
    side_a_votes integer DEFAULT 0 NOT NULL,
    side_b_votes integer DEFAULT 0 NOT NULL,
    created_at timestamp without time zone DEFAULT now(),
    updated_at timestamp without time zone DEFAULT now()
);

CREATE TABLE public.consensus_snapshots (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    player_id character varying NOT NULL,
    mode character varying(20) NOT NULL,
    average_rank real NOT NULL,
    snapshot_date timestamp without time zone NOT NULL
);

CREATE TABLE public.contributors (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    slug character varying(40) NOT NULL,
    name character varying(80) NOT NULL,
    role character varying(120),
    bio_md text DEFAULT ''::text NOT NULL,
    photo_url character varying(255),
    links jsonb DEFAULT '{}'::jsonb NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    user_id character varying
);

CREATE TABLE public.conversion_outbox (
    id bigint NOT NULL,
    event_id character varying(255) NOT NULL,
    platform character varying(16) NOT NULL,
    event_name character varying(64) NOT NULL,
    conversion character varying(32) NOT NULL,
    user_id character varying(64),
    payload jsonb NOT NULL,
    status character varying(16) DEFAULT 'pending'::character varying NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    event_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
    response_code integer,
    response_body text,
    sent_at timestamp with time zone
);

CREATE SEQUENCE public.conversion_outbox_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.conversion_outbox_id_seq OWNED BY public.conversion_outbox.id;

CREATE TABLE public.data_ingestion_jobs (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    source character varying(30) NOT NULL,
    data_type character varying(30) NOT NULL,
    season integer NOT NULL,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    records_processed integer DEFAULT 0,
    records_matched integer DEFAULT 0,
    unmatched_players text[] DEFAULT '{}'::text[],
    started_at timestamp without time zone,
    completed_at timestamp without time zone,
    error_message text,
    created_at timestamp without time zone DEFAULT now()
);

CREATE TABLE public.depth_chart_shares (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    team_id integer NOT NULL,
    season integer NOT NULL,
    position_role text NOT NULL,
    mlbam_id integer NOT NULL,
    share_pct numeric NOT NULL,
    updated_at timestamp without time zone DEFAULT now(),
    updated_by text
);

CREATE TABLE public.draft_content_overrides (
    path character varying(255) NOT NULL,
    content text NOT NULL,
    updated_at timestamp without time zone DEFAULT now()
);

CREATE TABLE public.draft_prospects (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    year integer DEFAULT 2026 NOT NULL,
    slug character varying(160) NOT NULL,
    name character varying(255) NOT NULL,
    "position" character varying(60),
    school character varying(255),
    level character varying(20),
    fr_rank integer,
    consensus_rank integer,
    tier character varying(100),
    fantasy_score integer,
    eta character varying(60),
    risk_tier character varying(30),
    bb_pct character varying(20),
    k_pct character varying(20),
    bbk character varying(20),
    max_ev character varying(20),
    avg_ev character varying(20),
    metrics_note text,
    pick integer,
    round character varying(10),
    team character varying(255),
    grade character varying(5),
    verdict character varying(20),
    signed_status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    signing_bonus integer,
    blurb text,
    profile_path character varying(255),
    is_free_sample boolean DEFAULT false NOT NULL,
    watchlist_tier character varying(100),
    player_id character varying,
    created_at timestamp without time zone DEFAULT now(),
    updated_at timestamp without time zone DEFAULT now()
);

CREATE TABLE public.draft_results (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    league_connection_id character varying NOT NULL,
    pick_number integer NOT NULL,
    round integer NOT NULL,
    team_key character varying(100) NOT NULL,
    team_name character varying(255) NOT NULL,
    yahoo_player_id character varying(50),
    provider_player_id character varying(100),
    player_name character varying(255) NOT NULL,
    "position" character varying(50),
    team character varying(20),
    cost integer,
    created_at timestamp without time zone DEFAULT now()
);

CREATE TABLE public.email_category_optouts (
    email text NOT NULL,
    category character varying(32) NOT NULL,
    user_id character varying,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.email_clicks (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    campaign_id character varying(120) NOT NULL,
    user_id character varying,
    email text,
    url text NOT NULL,
    user_agent text,
    clicked_at timestamp without time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.email_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    resend_id text NOT NULL,
    event text NOT NULL,
    email text,
    campaign_id text,
    occurred_at timestamp with time zone NOT NULL,
    link text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.email_sends (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    campaign_id text NOT NULL,
    user_id character varying NOT NULL,
    email text NOT NULL,
    sent_at timestamp with time zone DEFAULT now() NOT NULL,
    resend_id text
);

CREATE TABLE public.email_unsubscribes (
    email text NOT NULL,
    user_id character varying,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.espn_user_secrets (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    user_id character varying NOT NULL,
    espn_s2 text NOT NULL,
    swid text NOT NULL,
    created_at timestamp without time zone DEFAULT now(),
    updated_at timestamp without time zone DEFAULT now()
);

CREATE TABLE public.experiment_events (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    experiment character varying(40) NOT NULL,
    variant_key character varying(40) NOT NULL,
    event character varying(20) NOT NULL,
    placement character varying(80) DEFAULT 'unknown'::character varying NOT NULL,
    page character varying(120),
    device_id character varying(40),
    user_id character varying,
    created_at timestamp without time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.external_projections (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    player_id character varying NOT NULL,
    season integer NOT NULL,
    projection_system character varying(30) NOT NULL,
    player_type character varying(10) NOT NULL,
    projected_stats jsonb NOT NULL,
    created_at timestamp without time zone DEFAULT now(),
    updated_at timestamp without time zone DEFAULT now()
);

CREATE TABLE public.fantrax_league_api_keys (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    user_id character varying NOT NULL,
    provider_league_id character varying(100) NOT NULL,
    api_key text NOT NULL,
    created_at timestamp without time zone DEFAULT now(),
    updated_at timestamp without time zone DEFAULT now()
);

CREATE TABLE public.fantrax_user_secrets (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    user_id character varying NOT NULL,
    user_secret_id text,
    session_cookie text,
    created_at timestamp without time zone DEFAULT now(),
    updated_at timestamp without time zone DEFAULT now()
);

CREATE TABLE public.grand_prize_activity_daily (
    league_id uuid NOT NULL,
    franchise_id uuid NOT NULL,
    day date NOT NULL,
    lineup_moves integer DEFAULT 0 NOT NULL,
    claims integer DEFAULT 0 NOT NULL,
    adds integer DEFAULT 0 NOT NULL,
    trades integer DEFAULT 0 NOT NULL,
    added_player_ids text[] DEFAULT '{}'::text[] NOT NULL,
    starter_slots integer,
    empty_slots integer,
    il_starters integer,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.grand_prize_awards (
    season_year integer NOT NULL,
    contest character varying(16) NOT NULL,
    place integer NOT NULL,
    user_id character varying NOT NULL,
    amount_cents integer,
    pro_code_id character varying(64),
    paypal_ref character varying(64),
    paid_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT grand_prize_awards_contest_chk CHECK (((contest)::text = ANY ((ARRAY['best_ball'::character varying, 'redraft'::character varying, 'league_prize'::character varying])::text[])))
);

CREATE TABLE public.grand_prize_entries (
    user_id character varying NOT NULL,
    season_year integer NOT NULL,
    accepted_rules_version character varying(32) NOT NULL,
    accepted_at timestamp with time zone DEFAULT now() NOT NULL,
    age_ok boolean DEFAULT false NOT NULL,
    state character varying(2) NOT NULL,
    status character varying(12) DEFAULT 'entered'::character varying NOT NULL,
    removed_reason text,
    removed_by character varying,
    removed_at timestamp with time zone,
    CONSTRAINT grand_prize_entries_status_chk CHECK (((status)::text = ANY ((ARRAY['entered'::character varying, 'removed'::character varying])::text[])))
);

CREATE TABLE public.grand_prize_flags (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    season_year integer NOT NULL,
    league_id uuid NOT NULL,
    franchise_id uuid,
    kind character varying(32) NOT NULL,
    ref text NOT NULL,
    detail jsonb DEFAULT '{}'::jsonb NOT NULL,
    status character varying(12) DEFAULT 'open'::character varying NOT NULL,
    decided_by character varying,
    decided_at timestamp with time zone,
    note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT grand_prize_flags_status_chk CHECK (((status)::text = ANY ((ARRAY['open'::character varying, 'cleared'::character varying, 'removed'::character varying])::text[])))
);

CREATE TABLE public.grand_prize_league_days (
    season_year integer NOT NULL,
    day date NOT NULL,
    league_id uuid NOT NULL,
    activity numeric(6,4),
    field numeric(6,4),
    draft numeric(6,4),
    league_index numeric(6,4),
    active_days_avg numeric(5,2),
    teams_at_three integer,
    computed_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.grand_prize_standings (
    season_year integer NOT NULL,
    contest character varying(16) NOT NULL,
    day date NOT NULL,
    franchise_id uuid NOT NULL,
    league_id uuid NOT NULL,
    user_id character varying,
    score numeric(12,4),
    cats jsonb,
    best_week numeric(10,2),
    league_index numeric(6,4),
    adjusted numeric(12,4),
    rank integer,
    eligible boolean DEFAULT true NOT NULL,
    why_not text,
    computed_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT grand_prize_standings_contest_chk CHECK (((contest)::text = ANY ((ARRAY['best_ball'::character varying, 'redraft'::character varying])::text[])))
);

CREATE TABLE public.historical_projections (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    sport character varying(20) DEFAULT 'baseball'::character varying NOT NULL,
    system character varying(30) NOT NULL,
    season integer NOT NULL,
    capture character varying(10) NOT NULL,
    as_of_date date NOT NULL,
    player_type character varying(10) NOT NULL,
    player_key character varying(40) NOT NULL,
    mlbam_id character varying(20),
    fangraphs_id character varying(20),
    player_name character varying(255) NOT NULL,
    team character varying(20),
    stats jsonb NOT NULL,
    source character varying(40) NOT NULL,
    snapshot_url character varying(1000),
    player_id character varying,
    imported_at timestamp without time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.historical_ranking_entries (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    list_id character varying NOT NULL,
    rank integer,
    player_name character varying(255) NOT NULL,
    team character varying(20),
    pos character varying(50),
    adp real,
    min_pick real,
    max_pick real,
    value real,
    mlbam_id character varying(20),
    player_id character varying
);

CREATE TABLE public.historical_ranking_lists (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    sport character varying(20) DEFAULT 'baseball'::character varying NOT NULL,
    source_key character varying(80) NOT NULL,
    source_name character varying(255) NOT NULL,
    expert character varying(255),
    list_type character varying(20) NOT NULL,
    scoring character varying(20) DEFAULT 'unknown'::character varying NOT NULL,
    position_scope character varying(10) DEFAULT 'overall'::character varying NOT NULL,
    season integer NOT NULL,
    as_of_date date NOT NULL,
    url character varying(1000) NOT NULL,
    snapshot_url character varying(1000),
    fetched_from character varying(20) NOT NULL,
    entry_count integer DEFAULT 0 NOT NULL,
    notes text,
    imported_at timestamp without time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.hitter_season_stats (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    player_id character varying NOT NULL,
    season integer NOT NULL,
    team character varying(10),
    age integer,
    pa integer DEFAULT 0,
    ab integer DEFAULT 0,
    hits integer DEFAULT 0,
    doubles integer DEFAULT 0,
    triples integer DEFAULT 0,
    hr integer DEFAULT 0,
    rbi integer DEFAULT 0,
    runs integer DEFAULT 0,
    sb integer DEFAULT 0,
    cs integer DEFAULT 0,
    bb integer DEFAULT 0,
    so integer DEFAULT 0,
    hbp integer DEFAULT 0,
    avg real,
    obp real,
    slg real,
    ops real,
    iso real,
    babip real,
    k_pct real,
    bb_pct real,
    exit_velocity real,
    exit_velocity_90 real,
    barrel_pct real,
    hard_hit_pct real,
    launch_angle real,
    sweet_spot_pct real,
    sprint_speed real,
    xba real,
    xslg real,
    xwoba real,
    woba real,
    chase_rate real,
    whiff_pct real,
    zone_contact_pct real,
    war_fangraphs real,
    wrc_plus real,
    ground_ball_pct real,
    fly_ball_pct real,
    line_drive_pct real,
    hr_fb_rate real,
    source character varying(20) DEFAULT 'savant'::character varying NOT NULL,
    created_at timestamp without time zone DEFAULT now(),
    updated_at timestamp without time zone DEFAULT now(),
    bat_speed real
);

CREATE TABLE public.hosted_app_devices (
    id uuid NOT NULL,
    user_id character varying(64) NOT NULL,
    platform character varying(10) DEFAULT 'ios'::character varying NOT NULL,
    push_to_start_token character varying(512),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    last_seen_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.hosted_arbitration (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    league_id uuid NOT NULL,
    season integer NOT NULL,
    from_franchise_id uuid NOT NULL,
    player_id character varying NOT NULL,
    amount numeric(10,2) DEFAULT 0 NOT NULL,
    applied_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.hosted_blind_bids (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    lot_id uuid NOT NULL,
    league_id uuid NOT NULL,
    franchise_id uuid NOT NULL,
    salary numeric(10,2) NOT NULL,
    years integer NOT NULL,
    salary_at timestamp with time zone DEFAULT now() NOT NULL,
    result character varying(8),
    void_reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.hosted_blind_lots (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    league_id uuid NOT NULL,
    season integer NOT NULL,
    player_id character varying NOT NULL,
    nominated_by uuid NOT NULL,
    nominated_on date NOT NULL,
    nominated_at timestamp with time zone DEFAULT now() NOT NULL,
    closes_at timestamp with time zone NOT NULL,
    status character varying(12) DEFAULT 'open'::character varying NOT NULL,
    winner_franchise_id uuid,
    price numeric(10,2),
    years integer,
    bid_count integer,
    awarded_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.hosted_board_posts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    league_id uuid NOT NULL,
    parent_id uuid,
    user_id character varying(64) NOT NULL,
    display_name character varying(60),
    title character varying(120),
    body text NOT NULL,
    pinned boolean DEFAULT false NOT NULL,
    poll jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.hosted_board_votes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    post_id uuid NOT NULL,
    user_id character varying(64) NOT NULL,
    option_idx integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.hosted_box_entries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    league_id uuid NOT NULL,
    franchise_id uuid NOT NULL,
    box_id character varying(12) NOT NULL,
    player_id character varying NOT NULL,
    swapped_from character varying,
    swapped_at timestamp with time zone,
    submitted_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.hosted_bracket_picks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    league_id uuid NOT NULL,
    franchise_id uuid NOT NULL,
    series_key character varying(16) NOT NULL,
    team_id integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.hosted_cap_ledger (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    league_id uuid NOT NULL,
    franchise_id uuid NOT NULL,
    season integer NOT NULL,
    entry_type character varying(16) NOT NULL,
    amount numeric(10,2) NOT NULL,
    ref jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.hosted_chat_channels (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    league_id uuid NOT NULL,
    slug character varying(100) NOT NULL,
    kind character varying(8) DEFAULT 'talk'::character varying NOT NULL,
    feed_key character varying(24),
    is_main boolean DEFAULT false NOT NULL,
    is_private boolean DEFAULT false NOT NULL,
    read_only boolean DEFAULT false NOT NULL,
    topic character varying(300),
    "position" integer DEFAULT 0 NOT NULL,
    discord_channel_id character varying(32),
    discord_webhook_id character varying(32),
    discord_webhook_token text,
    discord_seen_id character varying(32),
    created_by character varying(64),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    archived_at timestamp with time zone,
    CONSTRAINT hosted_chat_channels_kind_check CHECK (((kind)::text = ANY ((ARRAY['talk'::character varying, 'feed'::character varying])::text[])))
);

CREATE TABLE public.hosted_chat_reports (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    league_id uuid NOT NULL,
    reporter_user_id character varying(64) NOT NULL,
    reported_user_id character varying(64) NOT NULL,
    content_kind character varying(16) NOT NULL,
    content_id uuid NOT NULL,
    content_text text NOT NULL,
    reason character varying(24) NOT NULL,
    note character varying(500),
    status character varying(12) DEFAULT 'open'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    resolved_at timestamp with time zone,
    resolved_by character varying(64),
    CONSTRAINT hosted_chat_reports_content_kind_check CHECK (((content_kind)::text = ANY ((ARRAY['league_chat'::character varying, 'draft_chat'::character varying, 'board_post'::character varying])::text[]))),
    CONSTRAINT hosted_chat_reports_status_check CHECK (((status)::text = ANY ((ARRAY['open'::character varying, 'removed'::character varying, 'dismissed'::character varying])::text[])))
);

CREATE TABLE public.hosted_constitution_versions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    league_id uuid NOT NULL,
    version integer NOT NULL,
    body text NOT NULL,
    summary text,
    articles jsonb,
    by_user_id character varying,
    by_name text,
    published_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT hosted_constitution_versions_version_check CHECK ((version > 0))
);

CREATE TABLE public.hosted_contract_history (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    league_id uuid NOT NULL,
    player_id character varying NOT NULL,
    franchise_id uuid,
    event character varying(20) NOT NULL,
    season integer NOT NULL,
    salary numeric(10,2),
    years integer,
    start_season integer,
    detail jsonb DEFAULT '{}'::jsonb NOT NULL,
    actor_user_id character varying,
    at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.hosted_contracts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    league_id uuid NOT NULL,
    franchise_id uuid NOT NULL,
    player_id character varying NOT NULL,
    salary numeric(10,2) NOT NULL,
    years integer DEFAULT 1 NOT NULL,
    start_season integer NOT NULL,
    escalator_pct numeric(5,2) DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    contract_type character varying(12) DEFAULT 'standard'::character varying NOT NULL,
    escalator jsonb,
    options jsonb DEFAULT '[]'::jsonb NOT NULL,
    retained jsonb DEFAULT '[]'::jsonb NOT NULL,
    acquisition_round integer,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.hosted_daily_picks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    league_id uuid NOT NULL,
    franchise_id uuid NOT NULL,
    game_date date NOT NULL,
    slot character varying(8) NOT NULL,
    player_id character varying NOT NULL,
    alt_player_id character varying,
    game_pk integer,
    lock_at timestamp with time zone,
    status character varying(12) DEFAULT 'pending'::character varying NOT NULL,
    swapped_from character varying,
    auto boolean DEFAULT false NOT NULL,
    resolved_points numeric(8,2),
    resolved_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.hosted_day_schedule (
    game_pk integer NOT NULL,
    game_date date NOT NULL,
    game_type character varying(2) DEFAULT 'R'::character varying NOT NULL,
    series_round character varying(4),
    home_team_id integer NOT NULL,
    away_team_id integer NOT NULL,
    home_abbrev character varying(6),
    away_abbrev character varying(6),
    start_utc timestamp with time zone,
    status character varying(24) DEFAULT 'Scheduled'::character varying NOT NULL,
    home_probable_mlbam integer,
    away_probable_mlbam integer,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.hosted_discord_guilds (
    league_id uuid NOT NULL,
    guild_id character varying(32) NOT NULL,
    guild_name character varying(120),
    channels jsonb DEFAULT '{}'::jsonb NOT NULL,
    webhook_id character varying(32),
    webhook_token text,
    role_id character varying(32),
    connected_by character varying(64) NOT NULL,
    connected_at timestamp with time zone DEFAULT now() NOT NULL,
    status character varying(16) DEFAULT 'connected'::character varying NOT NULL,
    last_error text,
    last_post_at timestamp with time zone,
    posts integer DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.hosted_discord_members (
    league_id uuid NOT NULL,
    discord_user_id character varying(32) NOT NULL,
    username character varying(64),
    display_name character varying(64),
    nickname character varying(64),
    franchise_id uuid,
    not_in_league boolean DEFAULT false NOT NULL,
    matched_how character varying(12) DEFAULT 'commissioner'::character varying NOT NULL,
    matched_by_user character varying(64),
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT hosted_discord_members_matched_how_check CHECK (((matched_how)::text = ANY ((ARRAY['nickname'::character varying, 'commissioner'::character varying])::text[])))
);

CREATE TABLE public.hosted_discord_messages (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    league_id uuid NOT NULL,
    kind character varying(24) NOT NULL,
    ref_id character varying(64),
    channel_id character varying(32) NOT NULL,
    message_id character varying(32) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.hosted_draft_chat (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    draft_id uuid NOT NULL,
    user_id character varying NOT NULL,
    body text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.hosted_draft_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    draft_id uuid NOT NULL,
    seq integer NOT NULL,
    type character varying(24) NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.hosted_draft_picks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    league_id uuid NOT NULL,
    season integer NOT NULL,
    round integer NOT NULL,
    original_franchise_id uuid NOT NULL,
    current_franchise_id uuid NOT NULL,
    provenance jsonb DEFAULT '[]'::jsonb NOT NULL,
    used_by_draft_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    slot_no integer,
    conditions jsonb DEFAULT '[]'::jsonb NOT NULL,
    swap_rights jsonb DEFAULT '[]'::jsonb NOT NULL,
    protected_top integer
);

CREATE TABLE public.hosted_draft_queues (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    draft_id uuid NOT NULL,
    franchise_id uuid NOT NULL,
    queue jsonb DEFAULT '[]'::jsonb NOT NULL,
    watchlist jsonb DEFAULT '[]'::jsonb NOT NULL,
    autopick_enabled boolean DEFAULT true NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.hosted_draft_reactions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    draft_id uuid NOT NULL,
    target_kind character varying(8) NOT NULL,
    target_id character varying(64) NOT NULL,
    emoji character varying(16) NOT NULL,
    user_id character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT hosted_draft_reactions_target_kind_check CHECK (((target_kind)::text = ANY ((ARRAY['message'::character varying, 'pick'::character varying])::text[])))
);

CREATE TABLE public.hosted_draft_selections (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    draft_id uuid NOT NULL,
    pick_no integer NOT NULL,
    round integer NOT NULL,
    slot_in_round integer NOT NULL,
    franchise_id uuid NOT NULL,
    player_id character varying NOT NULL,
    made_by character varying(16) DEFAULT 'user'::character varying NOT NULL,
    made_by_user_id character varying,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    bid numeric(10,2),
    years integer
);

CREATE TABLE public.hosted_drafts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    league_id uuid NOT NULL,
    type character varying(12) DEFAULT 'startup'::character varying NOT NULL,
    mode character varying(8) DEFAULT 'slow'::character varying NOT NULL,
    status character varying(12) DEFAULT 'scheduled'::character varying NOT NULL,
    rounds integer NOT NULL,
    third_round_reversal boolean DEFAULT false NOT NULL,
    pick_clock_seconds integer NOT NULL,
    pause_start_minutes integer,
    pause_end_minutes integer,
    timezone character varying(40) DEFAULT 'America/New_York'::character varying NOT NULL,
    draft_order jsonb NOT NULL,
    pool_filter jsonb DEFAULT '{"kind": "universe"}'::jsonb NOT NULL,
    scheduled_at timestamp with time zone,
    started_at timestamp with time zone,
    completed_at timestamp with time zone,
    current_pick_no integer,
    current_pick_deadline timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    format character varying(8) DEFAULT 'snake'::character varying NOT NULL,
    auction jsonb,
    current_lot jsonb
);

CREATE TABLE public.hosted_dues_ledger (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    league_id uuid NOT NULL,
    franchise_id uuid NOT NULL,
    season integer NOT NULL,
    amount numeric(10,2) NOT NULL,
    status character varying(10) DEFAULT 'pending'::character varying NOT NULL,
    method character varying(10),
    stripe_ref character varying(120),
    paid_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.hosted_faab_ledger (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    league_id uuid NOT NULL,
    franchise_id uuid NOT NULL,
    amount numeric(10,2) NOT NULL,
    entry_type character varying(12) NOT NULL,
    ref jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    season integer
);

CREATE TABLE public.hosted_franchises (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    league_id uuid NOT NULL,
    name character varying(60) NOT NULL,
    abbrev character varying(6),
    user_id character varying,
    claim_token character varying(24) NOT NULL,
    draft_position integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    points_cache numeric(10,2) DEFAULT 0 NOT NULL,
    color text,
    CONSTRAINT hosted_franchises_color_hex CHECK (((color IS NULL) OR (color ~ '^#[0-9A-F]{6}$'::text)))
);

CREATE TABLE public.hosted_ingest_log (
    game_date date NOT NULL,
    first_synced_at timestamp with time zone DEFAULT now() NOT NULL,
    last_synced_at timestamp with time zone DEFAULT now() NOT NULL,
    sync_count integer DEFAULT 1 NOT NULL,
    events_inserted integer DEFAULT 0 NOT NULL,
    corrections integer DEFAULT 0 NOT NULL,
    source character varying(16) DEFAULT 'statsapi'::character varying NOT NULL
);

CREATE TABLE public.hosted_intl_prospects (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    league_id uuid NOT NULL,
    name character varying(120) NOT NULL,
    origin character varying(8) DEFAULT 'NPB'::character varying NOT NULL,
    club character varying(80),
    positions text[] DEFAULT '{}'::text[] NOT NULL,
    age integer,
    posting_year integer,
    note character varying(280),
    player_id character varying,
    linked_at timestamp with time zone,
    created_by character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.hosted_keeper_ledger (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    league_id uuid NOT NULL,
    franchise_id uuid,
    player_id character varying NOT NULL,
    via character varying(16) NOT NULL,
    round integer,
    season integer NOT NULL,
    kept integer DEFAULT 0 NOT NULL,
    kept_total integer DEFAULT 0 NOT NULL,
    locked_round integer,
    price numeric(10,2),
    locked_price numeric(10,2),
    source character varying(16) NOT NULL,
    at timestamp with time zone NOT NULL,
    active boolean DEFAULT true NOT NULL,
    left_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT hosted_keeper_ledger_kept_check CHECK ((kept >= 0)),
    CONSTRAINT hosted_keeper_ledger_kept_total_check CHECK ((kept_total >= 0))
);

CREATE TABLE public.hosted_league_audit (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    league_id uuid NOT NULL,
    actor_user_id character varying NOT NULL,
    action character varying(40) NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.hosted_league_backups (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    league_id uuid NOT NULL,
    taken_on date NOT NULL,
    kind character varying(12) DEFAULT 'nightly'::character varying NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    bytes integer DEFAULT 0 NOT NULL,
    created_by character varying,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.hosted_league_chat (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    league_id uuid NOT NULL,
    user_id character varying(64) NOT NULL,
    display_name character varying(60),
    body character varying(2000) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    reactions jsonb DEFAULT '{}'::jsonb NOT NULL,
    source character varying(12) DEFAULT 'site'::character varying NOT NULL,
    discord_message_id character varying(32),
    channel_id uuid,
    reply_to uuid,
    edited_at timestamp with time zone
);

CREATE TABLE public.hosted_leagues (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name character varying(80) NOT NULL,
    league_type character varying(16) DEFAULT 'dynasty'::character varying NOT NULL,
    commissioner_user_id character varying NOT NULL,
    team_count integer NOT NULL,
    season_year integer NOT NULL,
    state character varying(16) DEFAULT 'setup'::character varying NOT NULL,
    invite_code character varying(24) NOT NULL,
    settings jsonb DEFAULT '{}'::jsonb NOT NULL,
    source_connection_id character varying,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    kind character varying(24) DEFAULT 'dynasty'::character varying NOT NULL,
    mode character varying(12) DEFAULT 'season'::character varying NOT NULL,
    visibility character varying(12) DEFAULT 'private'::character varying NOT NULL
);

CREATE TABLE public.hosted_lineups (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    league_id uuid NOT NULL,
    franchise_id uuid NOT NULL,
    period_key character varying(16) NOT NULL,
    assignments jsonb DEFAULT '{}'::jsonb NOT NULL,
    locked_at timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.hosted_live_activities (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id character varying(64) NOT NULL,
    device_id uuid NOT NULL,
    draft_id uuid NOT NULL,
    update_token character varying(512),
    started_at timestamp with time zone,
    last_seq integer DEFAULT 0 NOT NULL,
    last_pushed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.hosted_matchups (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    league_id uuid NOT NULL,
    week integer NOT NULL,
    franchise_a uuid NOT NULL,
    franchise_b uuid,
    starts_on date NOT NULL,
    ends_on date NOT NULL,
    status character varying(10) DEFAULT 'scheduled'::character varying NOT NULL,
    result jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    playoff_round integer,
    bracket character varying(12),
    season_year integer
);

CREATE TABLE public.hosted_notifications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id character varying NOT NULL,
    league_id uuid,
    draft_id uuid,
    type character varying(32) NOT NULL,
    channel character varying(12) DEFAULT 'email'::character varying NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    status character varying(12) DEFAULT 'pending'::character varying NOT NULL,
    scheduled_at timestamp with time zone DEFAULT now() NOT NULL,
    sent_at timestamp with time zone,
    error text
);

CREATE TABLE public.hosted_player_values (
    league_id uuid NOT NULL,
    as_of date NOT NULL,
    player_id character varying NOT NULL,
    dollars numeric(8,2) NOT NULL,
    rank integer NOT NULL
);

CREATE TABLE public.hosted_push_subscriptions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id character varying(64) NOT NULL,
    endpoint text NOT NULL,
    p256dh text NOT NULL,
    auth text NOT NULL,
    user_agent text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    last_seen_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.hosted_push_tokens (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id character varying(64) NOT NULL,
    platform character varying(10) DEFAULT 'ios'::character varying NOT NULL,
    token character varying(255) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    last_seen_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.hosted_roster_history (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    league_id uuid NOT NULL,
    franchise_id uuid NOT NULL,
    player_id character varying NOT NULL,
    acquired_on date NOT NULL,
    released_on date,
    via character varying(16) DEFAULT 'draft'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.hosted_rosters (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    league_id uuid NOT NULL,
    franchise_id uuid NOT NULL,
    player_id character varying NOT NULL,
    slot character varying(8) DEFAULT 'bench'::character varying NOT NULL,
    keeper boolean DEFAULT false NOT NULL,
    acquired_via character varying(16) DEFAULT 'draft'::character varying NOT NULL,
    acquired_at timestamp with time zone DEFAULT now() NOT NULL,
    il_cleared_on date
);

CREATE TABLE public.hosted_scoring_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    source_event_key character varying(120) NOT NULL,
    game_date date NOT NULL,
    game_pk integer,
    player_id character varying NOT NULL,
    stat character varying(12) NOT NULL,
    value numeric(10,3) NOT NULL,
    reverses_key character varying(120),
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.hosted_season_archive (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    league_id uuid NOT NULL,
    season integer NOT NULL,
    standings jsonb DEFAULT '[]'::jsonb NOT NULL,
    awards jsonb DEFAULT '{}'::jsonb NOT NULL,
    rolled_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.hosted_season_history (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    league_id uuid NOT NULL,
    season integer NOT NULL,
    kind character varying(16) NOT NULL,
    source character varying(20) DEFAULT 'yahoo'::character varying NOT NULL,
    data jsonb DEFAULT '{}'::jsonb NOT NULL,
    imported_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.hosted_side_games (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    league_id uuid NOT NULL,
    game character varying(24) NOT NULL,
    key character varying(64) NOT NULL,
    user_id character varying(64) NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.hosted_standings_snapshots (
    league_id uuid NOT NULL,
    franchise_id uuid NOT NULL,
    snapshot_date date NOT NULL,
    rank integer NOT NULL,
    total numeric(12,2) DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.hosted_team_manager_invites (
    code character varying(24) NOT NULL,
    league_id uuid NOT NULL,
    franchise_id uuid NOT NULL,
    created_by character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    revoked_at timestamp with time zone
);

CREATE TABLE public.hosted_team_managers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    league_id uuid NOT NULL,
    franchise_id uuid NOT NULL,
    user_id character varying NOT NULL,
    role character varying(16) DEFAULT 'co_manager'::character varying NOT NULL,
    added_at timestamp with time zone DEFAULT now() NOT NULL,
    added_by character varying
);

CREATE TABLE public.hosted_trade_flags (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    league_id uuid NOT NULL,
    trade_id uuid NOT NULL,
    franchise_id uuid,
    kind character varying(8) NOT NULL,
    rule character varying(24),
    reason text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.hosted_trade_snapshots (
    trade_id uuid NOT NULL,
    league_id uuid NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    status character varying(12) NOT NULL,
    computed_at timestamp with time zone DEFAULT now() NOT NULL,
    blocks jsonb DEFAULT '{}'::jsonb NOT NULL
);

CREATE TABLE public.hosted_trades (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    league_id uuid NOT NULL,
    proposer_franchise_id uuid NOT NULL,
    status character varying(12) DEFAULT 'offered'::character varying NOT NULL,
    payload jsonb NOT NULL,
    acceptances jsonb DEFAULT '[]'::jsonb NOT NULL,
    expires_at timestamp with time zone,
    executed_at timestamp with time zone,
    review jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    group_id uuid,
    version integer DEFAULT 1 NOT NULL,
    proposer_user_id character varying
);

CREATE TABLE public.hosted_transactions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    league_id uuid NOT NULL,
    kind character varying(16) NOT NULL,
    status character varying(12) DEFAULT 'proposed'::character varying NOT NULL,
    franchise_id uuid,
    actor_user_id character varying,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    review jsonb DEFAULT '{}'::jsonb NOT NULL,
    ref jsonb DEFAULT '{}'::jsonb NOT NULL,
    executed_at timestamp with time zone,
    reversed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.hosted_user_blocks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    blocker_user_id character varying(64) NOT NULL,
    blocked_user_id character varying(64) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT hosted_user_blocks_check CHECK (((blocker_user_id)::text <> (blocked_user_id)::text))
);

CREATE TABLE public.hosted_waiver_claims (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    league_id uuid NOT NULL,
    franchise_id uuid NOT NULL,
    player_id character varying NOT NULL,
    drop_player_id character varying,
    bid numeric(10,2) DEFAULT 0 NOT NULL,
    status character varying(10) DEFAULT 'pending'::character varying NOT NULL,
    process_after timestamp with time zone DEFAULT now() NOT NULL,
    resolved_at timestamp with time zone,
    note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.league_activity_daily (
    league_id uuid NOT NULL,
    user_key text NOT NULL,
    user_id character varying,
    day date NOT NULL,
    sessions integer DEFAULT 0 NOT NULL,
    page_views integer DEFAULT 0 NOT NULL,
    pro_page_views integer DEFAULT 0 NOT NULL,
    ad_slots integer DEFAULT 0 NOT NULL,
    actions integer DEFAULT 0 NOT NULL,
    joins integer DEFAULT 0 NOT NULL,
    first_seen_at timestamp with time zone DEFAULT now() NOT NULL,
    last_seen_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.league_activity_events (
    id bigint NOT NULL,
    league_id uuid NOT NULL,
    user_id character varying,
    session_id character varying(64),
    source character varying(8) NOT NULL,
    device character varying(8) NOT NULL,
    kind character varying(8) NOT NULL,
    label character varying(80) NOT NULL,
    grp character varying(40) NOT NULL,
    route character varying(200) NOT NULL,
    method character varying(8),
    status smallint,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE SEQUENCE public.league_activity_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.league_activity_events_id_seq OWNED BY public.league_activity_events.id;

CREATE TABLE public.league_cap_adjustments (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    league_connection_id character varying NOT NULL,
    team_id character varying(100) NOT NULL,
    season integer NOT NULL,
    amount real NOT NULL,
    label character varying(255) NOT NULL,
    created_at timestamp without time zone DEFAULT now()
);

CREATE TABLE public.league_cap_audit (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    league_connection_id character varying NOT NULL,
    actor_user_id character varying,
    action character varying(40) NOT NULL,
    team_id character varying(100),
    payload jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.league_cap_settings (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    league_connection_id character varying NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    current_season integer NOT NULL,
    config jsonb NOT NULL,
    created_at timestamp without time zone DEFAULT now(),
    updated_at timestamp without time zone DEFAULT now()
);

CREATE TABLE public.league_connections (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    user_id character varying NOT NULL,
    provider character varying(20) NOT NULL,
    sport character varying(20) DEFAULT 'baseball'::character varying NOT NULL,
    provider_league_id character varying(100) NOT NULL,
    provider_team_id character varying(100),
    league_name character varying(255) NOT NULL,
    team_name character varying(255),
    team_count integer DEFAULT 12 NOT NULL,
    scoring_type character varying(255) DEFAULT 'head-to-head'::character varying NOT NULL,
    roster_slots text[] DEFAULT '{}'::text[],
    season_year integer NOT NULL,
    league_type character varying(20) DEFAULT 'redraft'::character varying NOT NULL,
    scoring_settings jsonb,
    league_group_id character varying,
    last_sync_at timestamp without time zone DEFAULT now(),
    is_active boolean DEFAULT true NOT NULL,
    is_default boolean DEFAULT false NOT NULL,
    sync_error character varying(100),
    sync_error_at timestamp without time zone,
    created_at timestamp without time zone DEFAULT now(),
    league_number character varying(16),
    archived_at timestamp with time zone,
    CONSTRAINT league_connections_sport_check CHECK (((sport)::text = ANY ((ARRAY['baseball'::character varying, 'football'::character varying])::text[])))
);

CREATE TABLE public.league_draft_profiles (
    connection_id character varying NOT NULL,
    team_provider_id character varying NOT NULL,
    profile jsonb NOT NULL,
    fitted_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.league_draft_results (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    connection_id character varying NOT NULL,
    season integer NOT NULL,
    provider_draft_id character varying NOT NULL,
    draft_type character varying,
    rounds integer,
    teams integer,
    order_type character varying,
    draft_order jsonb,
    picks jsonb NOT NULL,
    fetched_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.league_group_teams (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    league_group_id character varying NOT NULL,
    name character varying(255) NOT NULL,
    created_at timestamp without time zone DEFAULT now()
);

CREATE TABLE public.league_groups (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    user_id character varying NOT NULL,
    name character varying(255) NOT NULL,
    league_type character varying(20) DEFAULT 'redraft'::character varying NOT NULL,
    description text,
    created_at timestamp without time zone DEFAULT now(),
    updated_at timestamp without time zone DEFAULT now(),
    past_seasons_removed_at timestamp without time zone
);

CREATE TABLE public.league_invites (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    league_connection_id character varying NOT NULL,
    token character varying(64) NOT NULL,
    created_by character varying NOT NULL,
    default_role character varying(20) DEFAULT 'member'::character varying NOT NULL,
    team_id character varying(100),
    email character varying(255),
    expires_at timestamp with time zone,
    max_uses integer,
    uses integer DEFAULT 0 NOT NULL,
    revoked_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT league_invites_role_chk CHECK (((default_role)::text = ANY ((ARRAY['co_commissioner'::character varying, 'member'::character varying])::text[])))
);

CREATE TABLE public.league_keeper_projections (
    user_id character varying NOT NULL,
    league_connection_id character varying NOT NULL,
    settings jsonb DEFAULT '{}'::jsonb NOT NULL,
    calls jsonb DEFAULT '{}'::jsonb NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.league_members (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    league_connection_id character varying NOT NULL,
    user_id character varying NOT NULL,
    role character varying(20) DEFAULT 'member'::character varying NOT NULL,
    team_id character varying(100),
    status character varying(20) DEFAULT 'active'::character varying NOT NULL,
    invited_by character varying,
    invite_id character varying,
    joined_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT league_members_role_chk CHECK (((role)::text = ANY ((ARRAY['commissioner'::character varying, 'co_commissioner'::character varying, 'member'::character varying])::text[]))),
    CONSTRAINT league_members_status_chk CHECK (((status)::text = ANY ((ARRAY['active'::character varying, 'removed'::character varying])::text[])))
);

CREATE TABLE public.league_metrics_daily (
    league_id uuid NOT NULL,
    day date NOT NULL,
    kind text NOT NULL,
    visibility text NOT NULL,
    site_hosted boolean DEFAULT false NOT NULL,
    state text,
    team_count integer DEFAULT 0 NOT NULL,
    members integer DEFAULT 0 NOT NULL,
    claimed_seats integer DEFAULT 0 NOT NULL,
    active_managers_1d integer DEFAULT 0 NOT NULL,
    active_managers_7d integer DEFAULT 0 NOT NULL,
    sessions integer DEFAULT 0 NOT NULL,
    page_views integer DEFAULT 0 NOT NULL,
    pro_page_views integer DEFAULT 0 NOT NULL,
    anon_page_views integer DEFAULT 0 NOT NULL,
    ad_slots integer DEFAULT 0 NOT NULL,
    actions integer DEFAULT 0 NOT NULL,
    est_ad_revenue_cents numeric(12,2) DEFAULT 0 NOT NULL,
    revenue_basis text,
    pro_members integer DEFAULT 0 NOT NULL,
    pro_conversions integer DEFAULT 0 NOT NULL,
    pro_converted_members integer DEFAULT 0 NOT NULL,
    pro_checkouts integer DEFAULT 0 NOT NULL,
    invites_sent integer DEFAULT 0 NOT NULL,
    joins integer DEFAULT 0 NOT NULL,
    dues_set_cents bigint,
    dues_collected_cents bigint,
    computed_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.league_player_contracts (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    league_connection_id character varying NOT NULL,
    team_id character varying(100) NOT NULL,
    player_id character varying,
    player_name character varying(255) NOT NULL,
    "position" character varying(50),
    salary real NOT NULL,
    years integer DEFAULT 1 NOT NULL,
    start_season integer NOT NULL,
    contract_type character varying(20) DEFAULT 'standard'::character varying NOT NULL,
    status character varying(20) DEFAULT 'active'::character varying NOT NULL,
    dead_cap jsonb,
    is_keeper boolean DEFAULT false NOT NULL,
    first_kept_season integer,
    acquisition_round integer,
    notes text,
    created_at timestamp without time zone DEFAULT now(),
    updated_at timestamp without time zone DEFAULT now()
);

CREATE TABLE public.league_pro_purchases (
    id uuid NOT NULL,
    league_id uuid NOT NULL,
    buyer_user_id character varying NOT NULL,
    seats jsonb DEFAULT '[]'::jsonb NOT NULL,
    cents_per_team integer NOT NULL,
    amount_cents integer NOT NULL,
    status character varying(12) DEFAULT 'pending'::character varying NOT NULL,
    stripe_session_id character varying NOT NULL,
    stripe_payment_intent_id character varying,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    paid_at timestamp with time zone,
    refunded_at timestamp with time zone
);

CREATE TABLE public.league_pro_seats (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    purchase_id uuid NOT NULL,
    league_id uuid NOT NULL,
    user_id character varying NOT NULL,
    ends_at timestamp with time zone NOT NULL,
    revoked_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.league_pro_subscriptions (
    id uuid NOT NULL,
    league_id uuid NOT NULL,
    buyer_user_id character varying NOT NULL,
    seat_count integer NOT NULL,
    cents_per_seat integer NOT NULL,
    status character varying(12) DEFAULT 'pending'::character varying NOT NULL,
    stripe_session_id character varying NOT NULL,
    stripe_customer_id character varying NOT NULL,
    stripe_subscription_id character varying,
    current_period_end timestamp with time zone,
    cancel_at_period_end boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    started_at timestamp with time zone,
    ended_at timestamp with time zone
);

CREATE TABLE public.league_raptive_period (
    id bigint NOT NULL,
    league_id uuid,
    period_start date NOT NULL,
    period_end date NOT NULL,
    url text NOT NULL,
    pageviews integer DEFAULT 0 NOT NULL,
    pct_of_pageviews numeric(8,4),
    impressions numeric(14,2) DEFAULT 0 NOT NULL,
    impressions_per_pv numeric(8,3),
    earnings_cents numeric(12,2) DEFAULT 0 NOT NULL,
    rpm_cents numeric(10,2),
    cpm_cents numeric(10,2),
    viewability numeric(6,2),
    imported_at timestamp with time zone DEFAULT now() NOT NULL,
    imported_by character varying
);

CREATE SEQUENCE public.league_raptive_period_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.league_raptive_period_id_seq OWNED BY public.league_raptive_period.id;

CREATE TABLE public.league_rosters (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    league_connection_id character varying NOT NULL,
    team_id character varying(100) NOT NULL,
    team_name character varying(255) NOT NULL,
    is_user_team boolean DEFAULT false NOT NULL,
    updated_at timestamp without time zone DEFAULT now()
);

CREATE TABLE public.league_standings (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    league_connection_id character varying NOT NULL,
    team_key character varying(100) NOT NULL,
    team_id character varying(100) NOT NULL,
    team_name character varying(255) NOT NULL,
    manager_name character varying(255),
    rank integer,
    playoff_seed integer,
    wins integer DEFAULT 0,
    losses integer DEFAULT 0,
    ties integer DEFAULT 0,
    win_percentage character varying(10),
    points_for character varying(20),
    points_against character varying(20),
    games_back character varying(10),
    outcome character varying(50),
    category_stats jsonb,
    updated_at timestamp without time zone DEFAULT now()
);

CREATE TABLE public.league_trade_votes (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    trade_id character varying NOT NULL,
    user_id character varying NOT NULL,
    side character varying(1) NOT NULL,
    created_at timestamp without time zone DEFAULT now()
);

CREATE TABLE public.league_trades (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    league_connection_id character varying NOT NULL,
    transaction_key character varying(100) NOT NULL,
    transaction_id character varying(50) NOT NULL,
    status character varying(50) NOT NULL,
    "timestamp" timestamp without time zone NOT NULL,
    trader_team_key character varying(100) NOT NULL,
    trader_team_name character varying(255) NOT NULL,
    tradee_team_key character varying(100) NOT NULL,
    tradee_team_name character varying(255) NOT NULL,
    source character varying(20) DEFAULT 'provider'::character varying NOT NULL,
    created_at timestamp without time zone DEFAULT now(),
    money jsonb
);

CREATE TABLE public.league_transactions (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    league_connection_id character varying NOT NULL,
    transaction_key character varying(100) NOT NULL,
    transaction_id character varying(50) NOT NULL,
    type character varying(20) NOT NULL,
    status character varying(50) NOT NULL,
    "timestamp" timestamp without time zone NOT NULL,
    team_key character varying(100) NOT NULL,
    team_name character varying(255) NOT NULL,
    created_at timestamp without time zone DEFAULT now()
);

CREATE TABLE public.live_draft_reads (
    read_key character varying(160) NOT NULL,
    snapshot jsonb NOT NULL,
    read_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.managers (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    league_group_id character varying NOT NULL,
    name character varying(255) NOT NULL,
    email character varying(255),
    user_id character varying,
    provider_manager_id character varying(100),
    yahoo_guid character varying(100),
    fantrax_manager_id character varying(100),
    notes text,
    created_at timestamp without time zone DEFAULT now()
);

CREATE TABLE public.marketing_touches (
    id bigint NOT NULL,
    vid character varying(64) NOT NULL,
    user_id character varying(64),
    occurred_at timestamp with time zone DEFAULT now() NOT NULL,
    landing_page text,
    referrer text,
    utm_source character varying(200),
    utm_medium character varying(200),
    utm_campaign character varying(200),
    utm_content character varying(200),
    utm_term character varying(200),
    utm_id character varying(200),
    fbclid text,
    fbc text,
    rdt_cid text,
    ttclid text,
    gclid text,
    gbraid text,
    wbraid text,
    ip character varying(64),
    user_agent text,
    gpc boolean DEFAULT false NOT NULL,
    opted_out boolean DEFAULT false NOT NULL
);

CREATE SEQUENCE public.marketing_touches_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.marketing_touches_id_seq OWNED BY public.marketing_touches.id;

CREATE TABLE public.minor_league_stats (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    player_id character varying NOT NULL,
    season integer NOT NULL,
    level character varying(10) NOT NULL,
    team character varying(100),
    age integer,
    player_type character varying(10) NOT NULL,
    stats_json jsonb NOT NULL,
    pa integer,
    ip real,
    k_pct real,
    bb_pct real,
    exit_velocity real,
    barrel_pct real,
    avg_fastball_velocity real,
    source character varying(20) DEFAULT 'mlb_api'::character varying NOT NULL,
    created_at timestamp without time zone DEFAULT now()
);

CREATE TABLE public.mlb_fa_deals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    offseason integer NOT NULL,
    kind character varying(10) NOT NULL,
    mlbam_id integer,
    player_id character varying,
    player_name character varying(120) NOT NULL,
    "position" character varying(10),
    birth_date date,
    old_club character varying(10),
    old_club_abroad_label character varying(10),
    old_club_abroad_full character varying(120),
    new_club character varying(10) NOT NULL,
    minor_league boolean DEFAULT false NOT NULL,
    reported_date date,
    official_date date,
    feed_transaction_id integer,
    feed_description text,
    years integer,
    total numeric(10,3),
    signing_bonus numeric(10,3),
    opt_out_after integer,
    options jsonb DEFAULT '[]'::jsonb NOT NULL,
    qualifying_offer character varying(10),
    notes jsonb DEFAULT '[]'::jsonb NOT NULL,
    sources jsonb DEFAULT '[]'::jsonb NOT NULL,
    terms_set_by character varying,
    terms_set_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT mlb_fa_deals_date_check CHECK (((reported_date IS NOT NULL) OR (official_date IS NOT NULL))),
    CONSTRAINT mlb_fa_deals_kind_check CHECK (((kind)::text = ANY ((ARRAY['signing'::character varying, 'extension'::character varying])::text[])))
);

CREATE TABLE public.mlb_fa_pool (
    id bigint NOT NULL,
    offseason integer NOT NULL,
    feed_transaction_id integer NOT NULL,
    mlbam_id integer NOT NULL,
    player_name character varying(120) NOT NULL,
    how character varying(10) NOT NULL,
    old_club character varying(10) NOT NULL,
    date date NOT NULL,
    feed_description text,
    qualifying_offer character varying(10),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT mlb_fa_pool_how_check CHECK (((how)::text = ANY ((ARRAY['declared'::character varying, 'released'::character varying])::text[])))
);

CREATE SEQUENCE public.mlb_fa_pool_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.mlb_fa_pool_id_seq OWNED BY public.mlb_fa_pool.id;

CREATE TABLE public.mlb_fa_trades (
    feed_transaction_id integer NOT NULL,
    offseason integer NOT NULL,
    date date NOT NULL,
    description text NOT NULL,
    club_a character varying(40) NOT NULL,
    club_b character varying(40) NOT NULL,
    sides jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.mlb_free_agency_proposals (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    kind character varying(10) NOT NULL,
    deal_id character varying,
    player_name text NOT NULL,
    mlbam_id integer,
    player_key character varying(120) NOT NULL,
    deal_kind character varying(10) NOT NULL,
    to_club character varying(4) NOT NULL,
    from_club character varying(4),
    deal_date date NOT NULL,
    terms jsonb NOT NULL,
    summary text NOT NULL,
    conflict text,
    dropped jsonb DEFAULT '[]'::jsonb NOT NULL,
    model character varying(60) NOT NULL,
    searches integer DEFAULT 0 NOT NULL,
    input_tokens integer DEFAULT 0 NOT NULL,
    output_tokens integer DEFAULT 0 NOT NULL,
    cost_usd numeric(10,6) DEFAULT 0 NOT NULL,
    status character varying(10) DEFAULT 'pending'::character varying NOT NULL,
    edited boolean DEFAULT false NOT NULL,
    decided_by character varying,
    decided_at timestamp with time zone,
    approved_deal_id character varying,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.mlb_free_agency_research_attempts (
    subject character varying(160) NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    last_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
    last_outcome character varying(20) NOT NULL,
    last_note text
);

CREATE TABLE public.mlb_games (
    game_pk integer NOT NULL,
    season integer NOT NULL,
    game_date date NOT NULL,
    game_type character varying(5) NOT NULL,
    venue_id integer,
    venue_name character varying(100),
    home_team_id integer,
    away_team_id integer,
    status character varying(20),
    updated_at timestamp without time zone DEFAULT now()
);

CREATE TABLE public.mlb_lineups (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    game_pk integer NOT NULL,
    game_date date NOT NULL,
    team_id integer NOT NULL,
    opp_team_id integer,
    mlbam_id integer NOT NULL,
    slot integer NOT NULL,
    opp_sp_hand character varying(1),
    updated_at timestamp without time zone DEFAULT now()
);

CREATE TABLE public.mle_factors (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    from_level character varying(10) NOT NULL,
    to_level character varying(10) NOT NULL,
    component character varying(20) NOT NULL,
    player_type character varying(10) NOT NULL,
    factor real NOT NULL,
    sample_size integer,
    season_range character varying(20),
    fit_version character varying(20) DEFAULT 'v3.0.0'::character varying NOT NULL,
    league_id integer,
    era_tag text,
    experience_tier text,
    updated_at timestamp without time zone DEFAULT now()
);

CREATE TABLE public.mock_drafts (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    user_id character varying,
    sport character varying(20) DEFAULT 'baseball'::character varying NOT NULL,
    mode character varying(20) NOT NULL,
    config jsonb NOT NULL,
    picks jsonb NOT NULL,
    pool jsonb NOT NULL,
    created_at timestamp without time zone DEFAULT now() NOT NULL,
    CONSTRAINT mock_drafts_sport_check CHECK (((sport)::text = ANY ((ARRAY['baseball'::character varying, 'football'::character varying])::text[])))
);

CREATE TABLE public.model_coefficients (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    model_name character varying(50) NOT NULL,
    model_version character varying(20) NOT NULL,
    target_stat character varying(30) NOT NULL,
    coefficients jsonb NOT NULL,
    r_squared real,
    rmse real,
    mae real,
    training_sample_size integer,
    training_seasons jsonb,
    normalization_params jsonb,
    created_at timestamp without time zone DEFAULT now()
);

CREATE TABLE public.newsletter_subscribers (
    email character varying NOT NULL,
    source character varying DEFAULT 'site'::character varying NOT NULL,
    user_id character varying,
    confirm_token character varying,
    confirmed_at timestamp without time zone,
    created_at timestamp without time zone DEFAULT now()
);

CREATE TABLE public.notion_board_exports (
    user_id character varying(64) NOT NULL,
    board character varying(16) NOT NULL,
    page_id character varying(64) NOT NULL,
    database_id character varying(64),
    data_source_id character varying(64),
    database_url text,
    status character varying(16) DEFAULT 'idle'::character varying NOT NULL,
    done integer DEFAULT 0 NOT NULL,
    total integer DEFAULT 0 NOT NULL,
    last_error text,
    rows jsonb DEFAULT '{}'::jsonb NOT NULL,
    synced_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.notion_connections (
    user_id character varying(64) NOT NULL,
    workspace_id character varying(64) NOT NULL,
    workspace_name character varying(200),
    bot_id character varying(64) NOT NULL,
    access_token text NOT NULL,
    refresh_token text,
    connected_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.ownership_entries (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    source_id character varying NOT NULL,
    player_id character varying NOT NULL,
    percent_owned real NOT NULL,
    percent_started real,
    percent_change real,
    scraped_player_name character varying(255),
    scrape_job_id character varying,
    updated_at timestamp without time zone DEFAULT now()
);

CREATE TABLE public.ownership_history (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    player_id character varying NOT NULL,
    source_id character varying NOT NULL,
    percent_owned real NOT NULL,
    percent_started real,
    scraped_at timestamp without time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.page_seo_overrides (
    path character varying(200) NOT NULL,
    title character varying(200),
    description character varying(400),
    updated_by character varying(255),
    updated_at timestamp without time zone DEFAULT now() NOT NULL,
    h1 character varying(200),
    target_keyword character varying(120)
);

CREATE TABLE public.park_factors (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    team character varying(10) NOT NULL,
    season integer NOT NULL,
    runs_factor_overall real DEFAULT 100,
    runs_factor_lhb real,
    runs_factor_rhb real,
    hr_factor_overall real DEFAULT 100,
    source character varying(20) DEFAULT 'fangraphs'::character varying,
    updated_at timestamp without time zone DEFAULT now()
);

CREATE TABLE public.park_factors_v2 (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    venue_id integer NOT NULL,
    season integer NOT NULL,
    level character varying(10) DEFAULT 'MLB'::character varying NOT NULL,
    component character varying(20) NOT NULL,
    handedness character varying(2) DEFAULT 'B'::character varying NOT NULL,
    factor real NOT NULL,
    sample_size integer,
    window_years integer DEFAULT 3,
    updated_at timestamp without time zone DEFAULT now()
);

CREATE TABLE public.pitcher_season_stats (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    player_id character varying NOT NULL,
    season integer NOT NULL,
    team character varying(10),
    age integer,
    games integer DEFAULT 0,
    games_started integer DEFAULT 0,
    ip real DEFAULT 0,
    wins integer DEFAULT 0,
    losses integer DEFAULT 0,
    saves integer DEFAULT 0,
    holds integer DEFAULT 0,
    so integer DEFAULT 0,
    bb integer DEFAULT 0,
    hits_allowed integer DEFAULT 0,
    hr_allowed integer DEFAULT 0,
    er integer DEFAULT 0,
    era real,
    whip real,
    k_pct real,
    bb_pct real,
    k_bb_pct real,
    k_9 real,
    bb_9 real,
    hr_9 real,
    babip real,
    lob_pct real,
    fip real,
    xfip real,
    siera real,
    avg_fastball_velocity real,
    max_fastball_velocity real,
    avg_spin_rate real,
    stuff_plus real,
    location_plus real,
    pitching_plus real,
    xera real,
    xba real,
    xwoba real,
    chase_rate real,
    whiff_pct real,
    csw_pct real,
    ground_ball_pct real,
    fly_ball_pct real,
    hr_fb_rate real,
    war_fangraphs real,
    pitch_mix jsonb,
    source character varying(20) DEFAULT 'savant'::character varying NOT NULL,
    created_at timestamp without time zone DEFAULT now(),
    updated_at timestamp without time zone DEFAULT now(),
    barrel_pct real,
    hard_hit_pct real
);

CREATE TABLE public.platform_waitlist (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    email text NOT NULL,
    role text,
    current_platform text,
    league_type text,
    team_count integer,
    notes text,
    user_id character varying,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.player_component_seasons (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    mlbam_id integer NOT NULL,
    season integer NOT NULL,
    level character varying(10) DEFAULT 'MLB'::character varying NOT NULL,
    player_type character varying(10) NOT NULL,
    age integer,
    team character varying(10),
    league_id integer,
    pa integer,
    ab integer,
    games integer,
    games_started integer,
    ip real,
    tbf integer,
    hits integer,
    doubles integer,
    triples integer,
    hr integer,
    bb integer,
    so integer,
    hbp integer,
    sb integer,
    cs integer,
    rbi integer,
    runs integer,
    wins integer,
    losses integer,
    saves integer,
    holds integer,
    er integer,
    hits_allowed integer,
    hr_allowed integer,
    bb_allowed integer,
    so_pitched integer,
    raw jsonb,
    source character varying(20) DEFAULT 'statsapi'::character varying NOT NULL,
    created_at timestamp without time zone DEFAULT now(),
    updated_at timestamp without time zone DEFAULT now()
);

CREATE TABLE public.player_edits (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    player_id character varying(255) NOT NULL,
    edited_by character varying(255),
    edited_by_email character varying(255),
    field_name character varying(100) NOT NULL,
    old_value text,
    new_value text,
    created_at timestamp without time zone DEFAULT now()
);

CREATE TABLE public.player_id_map (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    mlbam_id integer NOT NULL,
    fangraphs_id character varying(20),
    bbref_id character varying(20),
    retro_id character varying(20),
    internal_player_id character varying,
    name_first character varying(100),
    name_last character varying(100),
    birth_date date,
    updated_at timestamp without time zone DEFAULT now()
);

CREATE TABLE public.player_name_mappings (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    scraped_name character varying(255) NOT NULL,
    player_id character varying NOT NULL,
    source_id character varying,
    created_at timestamp without time zone DEFAULT now()
);

CREATE TABLE public.player_news (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    player_id character varying NOT NULL,
    mlbam_id integer NOT NULL,
    source character varying(30) NOT NULL,
    kind character varying(40) NOT NULL,
    external_id character varying(120) NOT NULL,
    headline text NOT NULL,
    body text,
    url text,
    tone character varying(10) DEFAULT 'neutral'::character varying NOT NULL,
    team character varying(60),
    event_date date NOT NULL,
    published_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.player_notes (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    player_id character varying NOT NULL,
    mlbam_id integer NOT NULL,
    note_date date NOT NULL,
    trigger character varying(20) NOT NULL,
    trigger_key character varying(160) NOT NULL,
    trigger_detail text,
    headline text NOT NULL,
    body text NOT NULL,
    facts jsonb NOT NULL,
    model character varying(60) NOT NULL,
    input_tokens integer DEFAULT 0 NOT NULL,
    output_tokens integer DEFAULT 0 NOT NULL,
    cost_usd numeric(10,6) DEFAULT 0 NOT NULL,
    unknown_numbers jsonb DEFAULT '[]'::jsonb NOT NULL,
    style_problems jsonb DEFAULT '[]'::jsonb NOT NULL,
    rewrites integer DEFAULT 0 NOT NULL,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    review_note text,
    reviewed_by character varying,
    reviewed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.player_position_eligibility (
    player_id character varying NOT NULL,
    season integer NOT NULL,
    profile text NOT NULL,
    positions text[] NOT NULL,
    primary_position text,
    basis text NOT NULL,
    computed_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.player_position_games (
    player_id character varying NOT NULL,
    season integer NOT NULL,
    level text NOT NULL,
    "position" text NOT NULL,
    games integer DEFAULT 0 NOT NULL,
    games_started integer DEFAULT 0 NOT NULL,
    relief_appearances integer,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.player_projections (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    player_id character varying NOT NULL,
    season integer NOT NULL,
    player_type character varying(10) NOT NULL,
    projected_stats jsonb NOT NULL,
    projected_stats_p10 jsonb,
    projected_stats_p50 jsonb,
    projected_stats_p90 jsonb,
    fantasy_values jsonb,
    injury_risk real,
    breakout_probability real,
    bust_probability real,
    years_of_projection integer DEFAULT 1,
    surplus_value real,
    archetype_id integer,
    archetype_name character varying(50),
    x_stats_residual jsonb,
    model_inputs jsonb,
    model_version character varying(20) NOT NULL,
    confidence_score real,
    data_quality character varying(10),
    created_at timestamp without time zone DEFAULT now(),
    updated_at timestamp without time zone DEFAULT now(),
    week integer
);

CREATE TABLE public.player_ratings (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    player_id character varying NOT NULL,
    mode character varying(20) NOT NULL,
    rating real DEFAULT 50 NOT NULL,
    total_votes integer DEFAULT 0 NOT NULL,
    weight real DEFAULT 1 NOT NULL,
    created_at timestamp without time zone DEFAULT now(),
    updated_at timestamp without time zone DEFAULT now()
);

CREATE TABLE public.player_search_selections (
    id bigint NOT NULL,
    player_id text NOT NULL,
    sport text NOT NULL,
    visitor_hash text NOT NULL,
    day date NOT NULL,
    surface text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE SEQUENCE public.player_search_selections_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.player_search_selections_id_seq OWNED BY public.player_search_selections.id;

CREATE TABLE public.player_season_stats (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    league_connection_id character varying NOT NULL,
    yahoo_player_id character varying(50) NOT NULL,
    provider_player_id character varying(100),
    player_name character varying(255) NOT NULL,
    "position" character varying(50),
    team character varying(20),
    stats_json text,
    fantasy_points character varying(20),
    games_played integer,
    created_at timestamp without time zone DEFAULT now()
);

CREATE TABLE public.player_transactions (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    mlbam_id integer NOT NULL,
    transaction_id integer NOT NULL,
    transaction_type text NOT NULL,
    date date NOT NULL,
    description text,
    il_days integer,
    created_at timestamp without time zone DEFAULT now()
);

CREATE TABLE public.players (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    sport character varying(20) DEFAULT 'baseball'::character varying NOT NULL,
    name character varying(255) NOT NULL,
    team character varying(10) NOT NULL,
    positions text[] NOT NULL,
    age integer NOT NULL,
    birth_date date,
    is_prospect boolean DEFAULT false NOT NULL,
    prospect_eta character varying(10),
    mlbam_id character varying(20),
    fangraphs_id character varying(20),
    fangraphs_slug character varying(100),
    savant_id character varying(20),
    sleeper_id character varying(20),
    image_url character varying(500),
    retired boolean DEFAULT false NOT NULL,
    created_at timestamp without time zone DEFAULT now(),
    updated_at timestamp without time zone DEFAULT now(),
    depth_chart_order integer,
    depth_chart_position character varying(10),
    injury_status character varying(30),
    injury_body_part character varying(60),
    injury_notes text,
    practice_participation character varying(40),
    roster_status character varying(30),
    years_exp integer,
    gsis_id character varying(20),
    espn_id character varying(20),
    yahoo_id character varying(20),
    draft_year integer,
    draft_round integer,
    draft_pick integer,
    draft_ovr integer,
    news_updated_at timestamp with time zone,
    level character varying(8),
    org character varying(10),
    roster_source character varying(20),
    last_seen_on date,
    affiliation character varying(120),
    rookie_class integer,
    CONSTRAINT players_sport_check CHECK (((sport)::text = ANY ((ARRAY['baseball'::character varying, 'football'::character varying])::text[])))
);

CREATE TABLE public.pool_snapshots (
    key text NOT NULL,
    stamp text NOT NULL,
    payload text NOT NULL,
    bytes integer NOT NULL,
    saved_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.position_overrides (
    player_id character varying NOT NULL,
    positions text[] NOT NULL,
    reason text,
    updated_by text,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.power_ranking_snapshots (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    league_connection_id character varying NOT NULL,
    snapshot_date character varying(10) NOT NULL,
    mode character varying(30) NOT NULL,
    team_id character varying(100) NOT NULL,
    team_name character varying(255) NOT NULL,
    rank integer NOT NULL,
    score real,
    ranked_player_count integer,
    total_players integer,
    created_at timestamp without time zone DEFAULT now()
);

CREATE TABLE public.power_rankings (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    voter_id character varying,
    mode character varying(20) NOT NULL,
    ranked_player_ids character varying[] NOT NULL,
    created_at timestamp without time zone DEFAULT now()
);

CREATE TABLE public.projection_config (
    id integer NOT NULL,
    config_key character varying(60) NOT NULL,
    config_value jsonb NOT NULL,
    updated_at timestamp without time zone DEFAULT now(),
    updated_by character varying(255)
);

ALTER TABLE public.projection_config ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.projection_config_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE public.projection_runs (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    model_version character varying(20) NOT NULL,
    season integer NOT NULL,
    status character varying(20) DEFAULT 'running'::character varying NOT NULL,
    players_projected integer DEFAULT 0,
    hitters_projected integer DEFAULT 0,
    pitchers_projected integer DEFAULT 0,
    started_at timestamp without time zone DEFAULT now(),
    completed_at timestamp without time zone,
    error_message text,
    config jsonb,
    created_at timestamp without time zone DEFAULT now()
);

CREATE TABLE public.projection_snapshots (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    season integer NOT NULL,
    system character varying(30) NOT NULL,
    snapshot_date date NOT NULL,
    mlbam_id integer,
    internal_player_id character varying,
    player_type character varying(10) NOT NULL,
    projected_stats jsonb NOT NULL,
    created_at timestamp without time zone DEFAULT now(),
    week integer
);

CREATE TABLE public.prospect_org_ranks (
    source character varying(16) NOT NULL,
    list_key character varying(32) NOT NULL,
    source_player_id character varying(32) NOT NULL,
    player_id character varying,
    player_name character varying(120) NOT NULL,
    org character varying(8) NOT NULL,
    org_rank integer NOT NULL,
    overall_rank integer,
    fv character varying(8),
    risk character varying(16),
    eta character varying(10),
    level character varying(8),
    "position" character varying(16),
    fetched_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.prospect_outcomes (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    mlbam_id integer NOT NULL,
    season integer NOT NULL,
    model_version character varying(20) NOT NULL,
    p_washout numeric,
    p_backup numeric,
    p_regular numeric,
    p_above_avg numeric,
    p_star numeric,
    eta_year integer,
    eta_confidence numeric,
    created_at timestamp without time zone DEFAULT now()
);

CREATE TABLE public.provider_player_ids (
    provider character varying(20) NOT NULL,
    sport character varying(20) DEFAULT 'baseball'::character varying NOT NULL,
    provider_player_id character varying(100) NOT NULL,
    player_id character varying NOT NULL,
    confirmed_count integer DEFAULT 1 NOT NULL,
    first_seen timestamp with time zone DEFAULT now() NOT NULL,
    last_seen timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.ranking_entries (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    source_id character varying NOT NULL,
    player_id character varying NOT NULL,
    mode character varying(20) NOT NULL,
    rank integer NOT NULL,
    tier integer,
    notes text,
    blurb text,
    draft_blurb text,
    blurb_published_at timestamp without time zone,
    scraped_player_name character varying(255),
    scrape_job_id character varying,
    updated_at timestamp without time zone DEFAULT now()
);

CREATE TABLE public.ranking_entry_blurb_history (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    entry_id character varying NOT NULL,
    blurb text,
    edited_by character varying(255),
    edited_by_email character varying(255),
    edited_at timestamp without time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.ranking_history (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    player_id character varying NOT NULL,
    source_id character varying NOT NULL,
    mode character varying(20) NOT NULL,
    rank integer NOT NULL,
    scraped_at timestamp without time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.ranking_position_tiers (
    source_id character varying NOT NULL,
    "position" character varying(8) NOT NULL,
    tiers jsonb DEFAULT '{}'::jsonb NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.ranking_publish_snapshots (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    source_id character varying NOT NULL,
    published_at timestamp without time zone DEFAULT now() NOT NULL,
    ranks jsonb NOT NULL,
    total_entries integer NOT NULL,
    summary jsonb
);

CREATE TABLE public.ranking_sources (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    name character varying(255) NOT NULL,
    url character varying(500) NOT NULL,
    author character varying(255),
    modes_supported text[] NOT NULL,
    format_tags text[] DEFAULT '{}'::text[] NOT NULL,
    update_frequency character varying(50) DEFAULT 'weekly'::character varying NOT NULL,
    last_updated timestamp without time zone DEFAULT now(),
    last_scraped_at timestamp without time zone,
    last_changed_at timestamp without time zone,
    is_active boolean DEFAULT true NOT NULL,
    is_archived boolean DEFAULT false NOT NULL,
    is_draft boolean DEFAULT false NOT NULL,
    published_at timestamp without time zone,
    published_rank_limit integer,
    exclude_from_consensus boolean DEFAULT false NOT NULL,
    intro_blurb text,
    last_post_at timestamp without time zone,
    prev_post_at timestamp without time zone,
    cron_schedule character varying(100),
    logo_url character varying(500),
    scraper_type character varying(50),
    scraper_config text,
    last_success_at timestamp without time zone,
    last_failure_at timestamp without time zone,
    last_error text,
    consecutive_failures integer DEFAULT 0 NOT NULL,
    created_at timestamp without time zone DEFAULT now(),
    user_id character varying,
    visibility character varying(10) DEFAULT 'private'::character varying NOT NULL,
    slug character varying(60)
);

CREATE TABLE public.ranking_wizard_ratings (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    source_id character varying NOT NULL,
    player_id character varying NOT NULL,
    rating real DEFAULT 50 NOT NULL,
    comparisons integer DEFAULT 0 NOT NULL,
    created_at timestamp without time zone DEFAULT now(),
    updated_at timestamp without time zone DEFAULT now()
);

CREATE TABLE public.raptive_daily (
    date date NOT NULL,
    earnings_cents numeric(12,2) DEFAULT 0 NOT NULL,
    pageviews integer DEFAULT 0 NOT NULL,
    sessions integer DEFAULT 0 NOT NULL,
    page_rpm_cents numeric(10,2),
    session_rpm_cents numeric(10,2),
    synced_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.raptive_dim_daily (
    date date NOT NULL,
    dimension text NOT NULL,
    key text NOT NULL,
    pageviews integer DEFAULT 0 NOT NULL,
    sessions integer DEFAULT 0 NOT NULL,
    earnings_cents numeric(12,2) DEFAULT 0 NOT NULL,
    page_rpm_cents numeric(10,2),
    session_rpm_cents numeric(10,2),
    synced_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT raptive_dim_daily_dimension_check CHECK ((dimension = ANY (ARRAY['traffic_source'::text, 'device'::text])))
);

CREATE TABLE public.raptive_page_daily (
    date date NOT NULL,
    path text NOT NULL,
    url text NOT NULL,
    pageviews integer DEFAULT 0 NOT NULL,
    earnings_cents numeric(12,2) DEFAULT 0 NOT NULL,
    impressions numeric(14,2) DEFAULT 0 NOT NULL,
    rpm_cents numeric(10,2),
    cpm_cents numeric(10,2),
    viewability numeric(6,2),
    league_id uuid,
    article_slug text,
    synced_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.raptive_sync_runs (
    id bigint NOT NULL,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    finished_at timestamp with time zone,
    ok boolean,
    error text,
    days_synced integer DEFAULT 0 NOT NULL,
    range_start date,
    range_end date,
    earnings_through date,
    analytics_through date,
    trigger text
);

CREATE SEQUENCE public.raptive_sync_runs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.raptive_sync_runs_id_seq OWNED BY public.raptive_sync_runs.id;

CREATE TABLE public.roster_players (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    league_roster_id character varying NOT NULL,
    player_id character varying,
    yahoo_player_id character varying(50),
    provider_player_id character varying(100),
    player_name character varying(255) NOT NULL,
    "position" character varying(50),
    roster_position character varying(50),
    team character varying(20),
    status character varying(50),
    updated_at timestamp without time zone DEFAULT now()
);

CREATE TABLE public.roster_snapshots (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    league_connection_id character varying NOT NULL,
    snapshot_date character varying(10) NOT NULL,
    team_id character varying(100) NOT NULL,
    team_name character varying(255) NOT NULL,
    created_at timestamp without time zone DEFAULT now()
);

CREATE TABLE public.rtsports_user_secrets (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    user_id character varying NOT NULL,
    account_id text NOT NULL,
    password text NOT NULL,
    created_at timestamp without time zone DEFAULT now(),
    updated_at timestamp without time zone DEFAULT now()
);

CREATE TABLE public.rum_vitals (
    id bigint NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    metric text NOT NULL,
    value double precision NOT NULL,
    route text NOT NULL,
    device text NOT NULL,
    conn text DEFAULT 'unknown'::text NOT NULL,
    signed_in boolean DEFAULT false NOT NULL,
    nav text DEFAULT 'navigate'::text NOT NULL,
    tab text
);

CREATE SEQUENCE public.rum_vitals_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.rum_vitals_id_seq OWNED BY public.rum_vitals.id;

CREATE TABLE public.scrape_failures (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    source_id character varying NOT NULL,
    mode character varying(20),
    attempts integer NOT NULL,
    error text NOT NULL,
    failed_at timestamp without time zone DEFAULT now()
);

CREATE TABLE public.scrape_jobs (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    source_id character varying NOT NULL,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    started_at timestamp without time zone,
    completed_at timestamp without time zone,
    entries_scraped integer DEFAULT 0,
    entries_matched integer DEFAULT 0,
    error_message text,
    unmatched_names text[] DEFAULT '{}'::text[],
    content_hash character varying(32),
    created_at timestamp without time zone DEFAULT now()
);

CREATE TABLE public.settings_ask_log (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    place character varying(12) NOT NULL,
    league_id uuid,
    question text NOT NULL,
    outcome character varying(16) NOT NULL,
    answer text,
    settings text[] DEFAULT '{}'::text[] NOT NULL,
    CONSTRAINT settings_ask_log_outcome_check CHECK (((outcome)::text = ANY ((ARRAY['answered'::character varying, 'no_setting'::character varying, 'not_supported'::character varying, 'off_topic'::character varying, 'drafted'::character varying, 'not_drafted'::character varying, 'failed'::character varying])::text[]))),
    CONSTRAINT settings_ask_log_place_check CHECK (((place)::text = ANY ((ARRAY['setup'::character varying, 'league'::character varying, 'draft'::character varying, 'describe'::character varying])::text[]))),
    CONSTRAINT settings_ask_log_question_check CHECK ((char_length(question) <= 4000))
);

CREATE TABLE public.signup_attributions (
    user_id character varying NOT NULL,
    referrer text,
    landing_page text,
    utm_source text,
    utm_medium text,
    utm_campaign text,
    utm_content text,
    utm_term text,
    first_seen_at timestamp without time zone,
    created_at timestamp without time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.simulation_distributions (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    player_id character varying NOT NULL,
    season integer NOT NULL,
    player_type character varying(10) NOT NULL,
    years_of_projection integer DEFAULT 1,
    simulation_count integer NOT NULL,
    stat_distributions jsonb NOT NULL,
    breakout_probability real,
    bust_probability real,
    injury_adjusted_pa jsonb,
    model_version character varying(20) NOT NULL,
    created_at timestamp without time zone DEFAULT now()
);

CREATE TABLE public.snapshot_players (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    snapshot_id character varying NOT NULL,
    player_id character varying,
    provider_player_id character varying(100),
    player_name character varying(255) NOT NULL,
    "position" character varying(50),
    roster_position character varying(50),
    team character varying(20),
    status character varying(50)
);

CREATE TABLE public.statcast_events (
    id bigint NOT NULL,
    game_pk bigint NOT NULL,
    game_date date NOT NULL,
    season integer NOT NULL,
    level character varying(8) DEFAULT 'MLB'::character varying NOT NULL,
    at_bat_index integer NOT NULL,
    pitch_number integer DEFAULT 0 NOT NULL,
    batter_mlbam_id integer NOT NULL,
    pitcher_mlbam_id integer NOT NULL,
    stand character varying(1),
    p_throws character varying(1),
    venue_id integer,
    event_type character varying(40),
    bb_type character varying(20),
    launch_speed real,
    launch_angle real,
    launch_speed_angle smallint,
    hit_distance real,
    est_woba_speedangle real,
    pitch_type character varying(8),
    release_speed real,
    release_spin_rate real,
    pfx_x real,
    pfx_z real,
    plate_x real,
    plate_z real,
    bat_speed real,
    swing_length real,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE SEQUENCE public.statcast_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.statcast_events_id_seq OWNED BY public.statcast_events.id;

CREATE TABLE public.stripe_webhook_events (
    event_id character varying NOT NULL,
    event_type character varying NOT NULL,
    received_at timestamp with time zone DEFAULT now() NOT NULL,
    processed_at timestamp with time zone
);

CREATE TABLE public.sync_jobs (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    league_connection_id character varying NOT NULL,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    started_at timestamp without time zone,
    completed_at timestamp without time zone,
    snapshot_date character varying(10),
    total_players integer,
    matched_players integer,
    error_message text,
    created_at timestamp without time zone DEFAULT now()
);

CREATE TABLE public.sync_league_counters (
    prefix character varying(3) NOT NULL,
    yy smallint NOT NULL,
    last_number integer NOT NULL
);

CREATE TABLE public.sync_proposals (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    player_id character varying(255) NOT NULL,
    source character varying(50) DEFAULT 'mlb'::character varying NOT NULL,
    field_name character varying(100) NOT NULL,
    current_value text,
    proposed_value text NOT NULL,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    reviewed_by character varying(255),
    reviewed_by_email character varying(255),
    reviewed_at timestamp without time zone,
    created_at timestamp without time zone DEFAULT now(),
    updated_at timestamp without time zone DEFAULT now()
);

CREATE TABLE public.sync_waitlist (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    email text NOT NULL,
    provider text NOT NULL,
    sport text NOT NULL,
    user_id character varying,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    notified_at timestamp with time zone
);

CREATE TABLE public.team_manager_history (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    league_group_team_id character varying NOT NULL,
    manager_id character varying NOT NULL,
    season_year integer NOT NULL,
    notes text,
    created_at timestamp without time zone DEFAULT now()
);

CREATE TABLE public.team_rosters (
    id bigint NOT NULL,
    team_id integer NOT NULL,
    roster_date date NOT NULL,
    season integer NOT NULL,
    mlbam_id integer NOT NULL,
    "position" character varying(8),
    status character varying(20),
    roster_type character varying(10) DEFAULT 'active'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE SEQUENCE public.team_rosters_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE public.team_rosters_id_seq OWNED BY public.team_rosters.id;

CREATE TABLE public.team_season_links (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    league_group_team_id character varying NOT NULL,
    league_connection_id character varying NOT NULL,
    provider_team_key character varying(100) NOT NULL,
    team_name character varying(255) NOT NULL,
    season_year integer NOT NULL,
    created_at timestamp without time zone DEFAULT now()
);

CREATE TABLE public.trade_draft_picks (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    trade_id character varying NOT NULL,
    round integer NOT NULL,
    original_team_key character varying(100),
    original_team_name character varying(255),
    source_team_key character varying(100) NOT NULL,
    destination_team_key character varying(100) NOT NULL,
    season integer
);

CREATE TABLE public.trade_evaluations (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    user_id character varying,
    league_mode boolean DEFAULT false NOT NULL,
    side_a_count integer NOT NULL,
    side_b_count integer NOT NULL,
    winner character varying(5),
    margin_pct real,
    created_at timestamp without time zone DEFAULT now()
);

CREATE TABLE public.trade_frv_snapshots (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    trade_id character varying NOT NULL,
    side_a_total_frv real NOT NULL,
    side_b_total_frv real NOT NULL,
    side_a_excess_frv real,
    side_b_excess_frv real,
    snapshot_date timestamp without time zone NOT NULL
);

CREATE TABLE public.trade_players (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    trade_id character varying NOT NULL,
    player_id character varying,
    yahoo_player_id character varying(50),
    provider_player_id character varying(100),
    player_name character varying(255) NOT NULL,
    "position" character varying(50),
    team character varying(20),
    source_team_key character varying(100) NOT NULL,
    destination_team_key character varying(100) NOT NULL
);

CREATE TABLE public.transaction_players (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    transaction_id character varying NOT NULL,
    player_id character varying,
    yahoo_player_id character varying(50),
    provider_player_id character varying(100),
    player_name character varying(255) NOT NULL,
    "position" character varying(50),
    team character varying(20),
    action character varying(20) NOT NULL,
    source_type character varying(20),
    destination_type character varying(20)
);

CREATE TABLE public.user_activity_daily (
    user_id character varying NOT NULL,
    day date NOT NULL,
    area character varying(40) NOT NULL,
    hits integer DEFAULT 0 NOT NULL,
    last_seen_at timestamp without time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.user_ad_keys (
    user_id character varying(64) NOT NULL,
    vid character varying(64),
    fbp text,
    fbc text,
    rdt_uuid text,
    ttp text,
    ip character varying(64),
    user_agent text,
    gpc boolean DEFAULT false NOT NULL,
    opted_out boolean DEFAULT false NOT NULL,
    last_paid_touch_id bigint,
    last_paid_at timestamp with time zone,
    last_paid_utm_source character varying(200),
    last_paid_utm_medium character varying(200),
    last_paid_utm_campaign character varying(200),
    last_paid_utm_content character varying(200),
    last_paid_fbc text,
    last_paid_rdt_cid text,
    last_paid_ttclid text,
    last_paid_gclid text,
    last_paid_gbraid text,
    last_paid_wbraid text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.user_discord_links (
    user_id character varying(64) NOT NULL,
    discord_user_id character varying(32) NOT NULL,
    discord_username character varying(64) NOT NULL,
    discord_global_name character varying(64),
    avatar_hash character varying(64),
    access_token text NOT NULL,
    refresh_token text,
    token_expires_at timestamp with time zone,
    scopes text DEFAULT ''::text NOT NULL,
    dm_channel_id character varying(32),
    dm_closed_at timestamp with time zone,
    linked_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE public.user_prefs (
    user_id character varying NOT NULL,
    trade_defaults jsonb DEFAULT '{}'::jsonb NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    setup_draft jsonb,
    app_prefs jsonb,
    board_prefs jsonb
);

CREATE TABLE public.user_rankings (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    user_id character varying NOT NULL,
    player_id character varying NOT NULL,
    mode character varying(20) NOT NULL,
    rank integer NOT NULL,
    notes text,
    created_at timestamp without time zone DEFAULT now(),
    updated_at timestamp without time zone DEFAULT now()
);

CREATE TABLE public.users (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    email character varying,
    first_name character varying,
    last_name character varying,
    profile_image_url character varying,
    username character varying(30),
    display_name character varying(50),
    bio character varying(200),
    username_changed_at timestamp without time zone,
    stripe_customer_id character varying,
    subscription_status character varying,
    subscription_price_id character varying,
    current_period_end timestamp without time zone,
    last_active_at timestamp without time zone,
    created_at timestamp without time zone DEFAULT now(),
    updated_at timestamp without time zone DEFAULT now(),
    cancel_at_period_end boolean DEFAULT false NOT NULL
);

CREATE TABLE public.votes (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    voter_id character varying,
    winner_id character varying NOT NULL,
    loser_id character varying NOT NULL,
    mode character varying(20) NOT NULL,
    winner_rating_before real,
    loser_rating_before real,
    created_at timestamp without time zone DEFAULT now()
);

CREATE TABLE public.weekly_matchups (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    league_connection_id character varying NOT NULL,
    week integer NOT NULL,
    team1_key character varying(100) NOT NULL,
    team1_name character varying(255) NOT NULL,
    team1_points character varying(20),
    team1_projected_points character varying(20),
    team2_key character varying(100) NOT NULL,
    team2_name character varying(255) NOT NULL,
    team2_points character varying(20),
    team2_projected_points character varying(20),
    winner_team_key character varying(100),
    is_tie boolean DEFAULT false,
    is_playoff boolean DEFAULT false,
    is_consolation boolean DEFAULT false,
    playoff_round character varying(50),
    week_start character varying(10),
    week_end character varying(10),
    payload jsonb,
    created_at timestamp without time zone DEFAULT now()
);

CREATE TABLE public.yahoo_oauth_tokens (
    id character varying DEFAULT gen_random_uuid() NOT NULL,
    user_id character varying NOT NULL,
    access_token text NOT NULL,
    refresh_token text NOT NULL,
    token_type character varying(50) DEFAULT 'bearer'::character varying NOT NULL,
    expires_at timestamp without time zone NOT NULL,
    scope text,
    is_admin_token boolean DEFAULT false NOT NULL,
    created_at timestamp without time zone DEFAULT now(),
    updated_at timestamp without time zone DEFAULT now()
);

ALTER TABLE ONLY public.ad_spend_daily ALTER COLUMN id SET DEFAULT nextval('public.ad_spend_daily_id_seq'::regclass);

ALTER TABLE ONLY public.admin_audit_log ALTER COLUMN id SET DEFAULT nextval('public.admin_audit_log_id_seq'::regclass);

ALTER TABLE ONLY public.admin_job_runs ALTER COLUMN id SET DEFAULT nextval('public.admin_job_runs_id_seq'::regclass);

ALTER TABLE ONLY public.admin_subscription_events ALTER COLUMN id SET DEFAULT nextval('public.admin_subscription_events_id_seq'::regclass);

ALTER TABLE ONLY public.article_views ALTER COLUMN id SET DEFAULT nextval('public.article_views_id_seq'::regclass);

ALTER TABLE ONLY public.bug_report_images ALTER COLUMN id SET DEFAULT nextval('public.bug_report_images_id_seq'::regclass);

ALTER TABLE ONLY public.bug_reports ALTER COLUMN id SET DEFAULT nextval('public.bug_reports_id_seq'::regclass);

ALTER TABLE ONLY public.conversion_outbox ALTER COLUMN id SET DEFAULT nextval('public.conversion_outbox_id_seq'::regclass);

ALTER TABLE ONLY public.league_activity_events ALTER COLUMN id SET DEFAULT nextval('public.league_activity_events_id_seq'::regclass);

ALTER TABLE ONLY public.league_raptive_period ALTER COLUMN id SET DEFAULT nextval('public.league_raptive_period_id_seq'::regclass);

ALTER TABLE ONLY public.marketing_touches ALTER COLUMN id SET DEFAULT nextval('public.marketing_touches_id_seq'::regclass);

ALTER TABLE ONLY public.mlb_fa_pool ALTER COLUMN id SET DEFAULT nextval('public.mlb_fa_pool_id_seq'::regclass);

ALTER TABLE ONLY public.player_search_selections ALTER COLUMN id SET DEFAULT nextval('public.player_search_selections_id_seq'::regclass);

ALTER TABLE ONLY public.raptive_sync_runs ALTER COLUMN id SET DEFAULT nextval('public.raptive_sync_runs_id_seq'::regclass);

ALTER TABLE ONLY public.rum_vitals ALTER COLUMN id SET DEFAULT nextval('public.rum_vitals_id_seq'::regclass);

ALTER TABLE ONLY public.statcast_events ALTER COLUMN id SET DEFAULT nextval('public.statcast_events_id_seq'::regclass);

ALTER TABLE ONLY public.team_rosters ALTER COLUMN id SET DEFAULT nextval('public.team_rosters_id_seq'::regclass);

ALTER TABLE ONLY public.ad_spend_daily
    ADD CONSTRAINT ad_spend_daily_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.admin_audit_log
    ADD CONSTRAINT admin_audit_log_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.admin_job_runs
    ADD CONSTRAINT admin_job_runs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.admin_mrr_daily
    ADD CONSTRAINT admin_mrr_daily_pkey PRIMARY KEY (day);

ALTER TABLE ONLY public.admin_subscription_events
    ADD CONSTRAINT admin_subscription_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.admin_subscription_events
    ADD CONSTRAINT admin_subscription_events_stripe_event_id_key UNIQUE (stripe_event_id);

ALTER TABLE ONLY public.aging_curves
    ADD CONSTRAINT aging_curves_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.app_channel_daily
    ADD CONSTRAINT app_channel_daily_pkey PRIMARY KEY (day, channel, metric);

ALTER TABLE ONLY public.app_first_sign_ins
    ADD CONSTRAINT app_first_sign_ins_pkey PRIMARY KEY (user_id, platform);

ALTER TABLE ONLY public.archetype_assignments
    ADD CONSTRAINT archetype_assignments_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.archetype_centroids
    ADD CONSTRAINT archetype_centroids_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.article_comments
    ADD CONSTRAINT article_comments_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.article_statuses
    ADD CONSTRAINT article_statuses_pkey PRIMARY KEY (slug);

ALTER TABLE ONLY public.article_views
    ADD CONSTRAINT article_views_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.backtest_results
    ADD CONSTRAINT backtest_results_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.blurb_images
    ADD CONSTRAINT blurb_images_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.bug_report_images
    ADD CONSTRAINT bug_report_images_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.bug_reports
    ADD CONSTRAINT bug_reports_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.cbs_user_secrets
    ADD CONSTRAINT cbs_user_secrets_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.checkout_attempts
    ADD CONSTRAINT checkout_attempts_pkey PRIMARY KEY (session_id);

ALTER TABLE ONLY public.community_trade_players
    ADD CONSTRAINT community_trade_players_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.community_trade_votes
    ADD CONSTRAINT community_trade_votes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.community_trades
    ADD CONSTRAINT community_trades_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.consensus_snapshots
    ADD CONSTRAINT consensus_snapshots_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.contributors
    ADD CONSTRAINT contributors_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.contributors
    ADD CONSTRAINT contributors_slug_key UNIQUE (slug);

ALTER TABLE ONLY public.conversion_outbox
    ADD CONSTRAINT conversion_outbox_event_platform_key UNIQUE (event_id, platform);

ALTER TABLE ONLY public.conversion_outbox
    ADD CONSTRAINT conversion_outbox_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.data_ingestion_jobs
    ADD CONSTRAINT data_ingestion_jobs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.depth_chart_shares
    ADD CONSTRAINT depth_chart_shares_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.draft_content_overrides
    ADD CONSTRAINT draft_content_overrides_pkey PRIMARY KEY (path);

ALTER TABLE ONLY public.draft_prospects
    ADD CONSTRAINT draft_prospects_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.draft_results
    ADD CONSTRAINT draft_results_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.email_category_optouts
    ADD CONSTRAINT email_category_optouts_pkey PRIMARY KEY (email, category);

ALTER TABLE ONLY public.email_clicks
    ADD CONSTRAINT email_clicks_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.email_events
    ADD CONSTRAINT email_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.email_events
    ADD CONSTRAINT email_events_resend_id_event_occurred_at_key UNIQUE (resend_id, event, occurred_at);

ALTER TABLE ONLY public.email_sends
    ADD CONSTRAINT email_sends_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.email_unsubscribes
    ADD CONSTRAINT email_unsubscribes_pkey PRIMARY KEY (email);

ALTER TABLE ONLY public.espn_user_secrets
    ADD CONSTRAINT espn_user_secrets_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.experiment_events
    ADD CONSTRAINT experiment_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.external_projections
    ADD CONSTRAINT external_projections_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.fantrax_league_api_keys
    ADD CONSTRAINT fantrax_league_api_keys_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.fantrax_user_secrets
    ADD CONSTRAINT fantrax_user_secrets_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.grand_prize_activity_daily
    ADD CONSTRAINT grand_prize_activity_daily_pkey PRIMARY KEY (franchise_id, day);

ALTER TABLE ONLY public.grand_prize_awards
    ADD CONSTRAINT grand_prize_awards_pkey PRIMARY KEY (season_year, contest, place, user_id);

ALTER TABLE ONLY public.grand_prize_entries
    ADD CONSTRAINT grand_prize_entries_pkey PRIMARY KEY (user_id, season_year);

ALTER TABLE ONLY public.grand_prize_flags
    ADD CONSTRAINT grand_prize_flags_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.grand_prize_league_days
    ADD CONSTRAINT grand_prize_league_days_pkey PRIMARY KEY (season_year, day, league_id);

ALTER TABLE ONLY public.grand_prize_standings
    ADD CONSTRAINT grand_prize_standings_pkey PRIMARY KEY (season_year, contest, day, franchise_id);

ALTER TABLE ONLY public.historical_projections
    ADD CONSTRAINT historical_projections_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.historical_ranking_entries
    ADD CONSTRAINT historical_ranking_entries_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.historical_ranking_lists
    ADD CONSTRAINT historical_ranking_lists_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.hitter_season_stats
    ADD CONSTRAINT hitter_season_stats_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.hosted_app_devices
    ADD CONSTRAINT hosted_app_devices_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.hosted_arbitration
    ADD CONSTRAINT hosted_arbitration_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.hosted_blind_bids
    ADD CONSTRAINT hosted_blind_bids_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.hosted_blind_lots
    ADD CONSTRAINT hosted_blind_lots_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.hosted_board_posts
    ADD CONSTRAINT hosted_board_posts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.hosted_board_votes
    ADD CONSTRAINT hosted_board_votes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.hosted_box_entries
    ADD CONSTRAINT hosted_box_entries_franchise_id_box_id_key UNIQUE (franchise_id, box_id);

ALTER TABLE ONLY public.hosted_box_entries
    ADD CONSTRAINT hosted_box_entries_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.hosted_bracket_picks
    ADD CONSTRAINT hosted_bracket_picks_franchise_id_series_key_key UNIQUE (franchise_id, series_key);

ALTER TABLE ONLY public.hosted_bracket_picks
    ADD CONSTRAINT hosted_bracket_picks_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.hosted_cap_ledger
    ADD CONSTRAINT hosted_cap_ledger_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.hosted_chat_channels
    ADD CONSTRAINT hosted_chat_channels_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.hosted_chat_reports
    ADD CONSTRAINT hosted_chat_reports_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.hosted_constitution_versions
    ADD CONSTRAINT hosted_constitution_versions_league_id_version_key UNIQUE (league_id, version);

ALTER TABLE ONLY public.hosted_constitution_versions
    ADD CONSTRAINT hosted_constitution_versions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.hosted_contract_history
    ADD CONSTRAINT hosted_contract_history_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.hosted_contracts
    ADD CONSTRAINT hosted_contracts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.hosted_daily_picks
    ADD CONSTRAINT hosted_daily_picks_franchise_id_game_date_slot_key UNIQUE (franchise_id, game_date, slot);

ALTER TABLE ONLY public.hosted_daily_picks
    ADD CONSTRAINT hosted_daily_picks_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.hosted_day_schedule
    ADD CONSTRAINT hosted_day_schedule_pkey PRIMARY KEY (game_pk);

ALTER TABLE ONLY public.hosted_discord_guilds
    ADD CONSTRAINT hosted_discord_guilds_pkey PRIMARY KEY (league_id);

ALTER TABLE ONLY public.hosted_discord_members
    ADD CONSTRAINT hosted_discord_members_pkey PRIMARY KEY (league_id, discord_user_id);

ALTER TABLE ONLY public.hosted_discord_messages
    ADD CONSTRAINT hosted_discord_messages_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.hosted_draft_chat
    ADD CONSTRAINT hosted_draft_chat_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.hosted_draft_events
    ADD CONSTRAINT hosted_draft_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.hosted_draft_picks
    ADD CONSTRAINT hosted_draft_picks_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.hosted_draft_queues
    ADD CONSTRAINT hosted_draft_queues_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.hosted_draft_reactions
    ADD CONSTRAINT hosted_draft_reactions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.hosted_draft_selections
    ADD CONSTRAINT hosted_draft_selections_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.hosted_drafts
    ADD CONSTRAINT hosted_drafts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.hosted_dues_ledger
    ADD CONSTRAINT hosted_dues_ledger_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.hosted_faab_ledger
    ADD CONSTRAINT hosted_faab_ledger_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.hosted_franchises
    ADD CONSTRAINT hosted_franchises_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.hosted_ingest_log
    ADD CONSTRAINT hosted_ingest_log_pkey PRIMARY KEY (game_date, source);

ALTER TABLE ONLY public.hosted_intl_prospects
    ADD CONSTRAINT hosted_intl_prospects_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.hosted_keeper_ledger
    ADD CONSTRAINT hosted_keeper_ledger_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.hosted_league_audit
    ADD CONSTRAINT hosted_league_audit_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.hosted_league_backups
    ADD CONSTRAINT hosted_league_backups_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.hosted_league_chat
    ADD CONSTRAINT hosted_league_chat_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.hosted_leagues
    ADD CONSTRAINT hosted_leagues_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.hosted_lineups
    ADD CONSTRAINT hosted_lineups_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.hosted_live_activities
    ADD CONSTRAINT hosted_live_activities_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.hosted_matchups
    ADD CONSTRAINT hosted_matchups_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.hosted_notifications
    ADD CONSTRAINT hosted_notifications_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.hosted_player_values
    ADD CONSTRAINT hosted_player_values_pkey PRIMARY KEY (league_id, as_of, player_id);

ALTER TABLE ONLY public.hosted_push_subscriptions
    ADD CONSTRAINT hosted_push_subscriptions_endpoint_key UNIQUE (endpoint);

ALTER TABLE ONLY public.hosted_push_subscriptions
    ADD CONSTRAINT hosted_push_subscriptions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.hosted_push_tokens
    ADD CONSTRAINT hosted_push_tokens_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.hosted_push_tokens
    ADD CONSTRAINT hosted_push_tokens_token_key UNIQUE (token);

ALTER TABLE ONLY public.hosted_roster_history
    ADD CONSTRAINT hosted_roster_history_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.hosted_rosters
    ADD CONSTRAINT hosted_rosters_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.hosted_scoring_events
    ADD CONSTRAINT hosted_scoring_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.hosted_season_archive
    ADD CONSTRAINT hosted_season_archive_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.hosted_season_history
    ADD CONSTRAINT hosted_season_history_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.hosted_side_games
    ADD CONSTRAINT hosted_side_games_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.hosted_standings_snapshots
    ADD CONSTRAINT hosted_standings_snapshots_pkey PRIMARY KEY (league_id, franchise_id, snapshot_date);

ALTER TABLE ONLY public.hosted_team_manager_invites
    ADD CONSTRAINT hosted_team_manager_invites_pkey PRIMARY KEY (code);

ALTER TABLE ONLY public.hosted_team_managers
    ADD CONSTRAINT hosted_team_managers_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.hosted_trade_flags
    ADD CONSTRAINT hosted_trade_flags_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.hosted_trade_snapshots
    ADD CONSTRAINT hosted_trade_snapshots_pkey PRIMARY KEY (trade_id);

ALTER TABLE ONLY public.hosted_trades
    ADD CONSTRAINT hosted_trades_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.hosted_transactions
    ADD CONSTRAINT hosted_transactions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.hosted_user_blocks
    ADD CONSTRAINT hosted_user_blocks_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.hosted_waiver_claims
    ADD CONSTRAINT hosted_waiver_claims_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.league_activity_daily
    ADD CONSTRAINT league_activity_daily_pkey PRIMARY KEY (league_id, user_key, day);

ALTER TABLE ONLY public.league_activity_events
    ADD CONSTRAINT league_activity_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.league_cap_adjustments
    ADD CONSTRAINT league_cap_adjustments_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.league_cap_audit
    ADD CONSTRAINT league_cap_audit_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.league_cap_settings
    ADD CONSTRAINT league_cap_settings_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.league_connections
    ADD CONSTRAINT league_connections_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.league_draft_profiles
    ADD CONSTRAINT league_draft_profiles_pkey PRIMARY KEY (connection_id, team_provider_id);

ALTER TABLE ONLY public.league_draft_results
    ADD CONSTRAINT league_draft_results_connection_draft_unique UNIQUE (connection_id, provider_draft_id);

ALTER TABLE ONLY public.league_draft_results
    ADD CONSTRAINT league_draft_results_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.league_group_teams
    ADD CONSTRAINT league_group_teams_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.league_groups
    ADD CONSTRAINT league_groups_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.league_invites
    ADD CONSTRAINT league_invites_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.league_keeper_projections
    ADD CONSTRAINT league_keeper_projections_pkey PRIMARY KEY (user_id, league_connection_id);

ALTER TABLE ONLY public.league_members
    ADD CONSTRAINT league_members_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.league_metrics_daily
    ADD CONSTRAINT league_metrics_daily_pkey PRIMARY KEY (league_id, day);

ALTER TABLE ONLY public.league_player_contracts
    ADD CONSTRAINT league_player_contracts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.league_pro_purchases
    ADD CONSTRAINT league_pro_purchases_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.league_pro_seats
    ADD CONSTRAINT league_pro_seats_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.league_pro_subscriptions
    ADD CONSTRAINT league_pro_subscriptions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.league_raptive_period
    ADD CONSTRAINT league_raptive_period_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.league_rosters
    ADD CONSTRAINT league_rosters_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.league_standings
    ADD CONSTRAINT league_standings_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.league_trade_votes
    ADD CONSTRAINT league_trade_votes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.league_trades
    ADD CONSTRAINT league_trades_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.league_transactions
    ADD CONSTRAINT league_transactions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.live_draft_reads
    ADD CONSTRAINT live_draft_reads_pkey PRIMARY KEY (read_key);

ALTER TABLE ONLY public.managers
    ADD CONSTRAINT managers_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.marketing_touches
    ADD CONSTRAINT marketing_touches_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.minor_league_stats
    ADD CONSTRAINT minor_league_stats_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.mlb_fa_deals
    ADD CONSTRAINT mlb_fa_deals_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.mlb_fa_pool
    ADD CONSTRAINT mlb_fa_pool_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.mlb_fa_trades
    ADD CONSTRAINT mlb_fa_trades_pkey PRIMARY KEY (feed_transaction_id);

ALTER TABLE ONLY public.mlb_free_agency_proposals
    ADD CONSTRAINT mlb_free_agency_proposals_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.mlb_free_agency_research_attempts
    ADD CONSTRAINT mlb_free_agency_research_attempts_pkey PRIMARY KEY (subject);

ALTER TABLE ONLY public.mlb_games
    ADD CONSTRAINT mlb_games_pkey PRIMARY KEY (game_pk);

ALTER TABLE ONLY public.mlb_lineups
    ADD CONSTRAINT mlb_lineups_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.mle_factors
    ADD CONSTRAINT mle_factors_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.mock_drafts
    ADD CONSTRAINT mock_drafts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.model_coefficients
    ADD CONSTRAINT model_coefficients_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.newsletter_subscribers
    ADD CONSTRAINT newsletter_subscribers_pkey PRIMARY KEY (email);

ALTER TABLE ONLY public.notion_board_exports
    ADD CONSTRAINT notion_board_exports_pkey PRIMARY KEY (user_id, board);

ALTER TABLE ONLY public.notion_connections
    ADD CONSTRAINT notion_connections_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY public.ownership_entries
    ADD CONSTRAINT ownership_entries_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.ownership_history
    ADD CONSTRAINT ownership_history_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.page_seo_overrides
    ADD CONSTRAINT page_seo_overrides_pkey PRIMARY KEY (path);

ALTER TABLE ONLY public.park_factors
    ADD CONSTRAINT park_factors_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.park_factors_v2
    ADD CONSTRAINT park_factors_v2_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.pitcher_season_stats
    ADD CONSTRAINT pitcher_season_stats_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.platform_waitlist
    ADD CONSTRAINT platform_waitlist_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.player_component_seasons
    ADD CONSTRAINT player_component_seasons_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.player_edits
    ADD CONSTRAINT player_edits_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.player_id_map
    ADD CONSTRAINT player_id_map_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.player_name_mappings
    ADD CONSTRAINT player_name_mappings_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.player_news
    ADD CONSTRAINT player_news_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.player_notes
    ADD CONSTRAINT player_notes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.player_position_eligibility
    ADD CONSTRAINT player_position_eligibility_pkey PRIMARY KEY (player_id, season, profile);

ALTER TABLE ONLY public.player_position_games
    ADD CONSTRAINT player_position_games_pkey PRIMARY KEY (player_id, season, level, "position");

ALTER TABLE ONLY public.player_projections
    ADD CONSTRAINT player_projections_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.player_ratings
    ADD CONSTRAINT player_ratings_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.player_search_selections
    ADD CONSTRAINT player_search_selections_once_per_day UNIQUE (player_id, visitor_hash, day);

ALTER TABLE ONLY public.player_search_selections
    ADD CONSTRAINT player_search_selections_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.player_season_stats
    ADD CONSTRAINT player_season_stats_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.player_transactions
    ADD CONSTRAINT player_transactions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.players
    ADD CONSTRAINT players_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.pool_snapshots
    ADD CONSTRAINT pool_snapshots_pkey PRIMARY KEY (key);

ALTER TABLE ONLY public.position_overrides
    ADD CONSTRAINT position_overrides_pkey PRIMARY KEY (player_id);

ALTER TABLE ONLY public.power_ranking_snapshots
    ADD CONSTRAINT power_ranking_snapshots_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.power_rankings
    ADD CONSTRAINT power_rankings_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.projection_config
    ADD CONSTRAINT projection_config_config_key_unique UNIQUE (config_key);

ALTER TABLE ONLY public.projection_config
    ADD CONSTRAINT projection_config_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.projection_runs
    ADD CONSTRAINT projection_runs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.projection_snapshots
    ADD CONSTRAINT projection_snapshots_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.prospect_org_ranks
    ADD CONSTRAINT prospect_org_ranks_pkey PRIMARY KEY (source, list_key, source_player_id);

ALTER TABLE ONLY public.prospect_outcomes
    ADD CONSTRAINT prospect_outcomes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.provider_player_ids
    ADD CONSTRAINT provider_player_ids_pkey PRIMARY KEY (provider, sport, provider_player_id);

ALTER TABLE ONLY public.ranking_entries
    ADD CONSTRAINT ranking_entries_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.ranking_entry_blurb_history
    ADD CONSTRAINT ranking_entry_blurb_history_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.ranking_history
    ADD CONSTRAINT ranking_history_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.ranking_position_tiers
    ADD CONSTRAINT ranking_position_tiers_pkey PRIMARY KEY (source_id, "position");

ALTER TABLE ONLY public.ranking_publish_snapshots
    ADD CONSTRAINT ranking_publish_snapshots_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.ranking_sources
    ADD CONSTRAINT ranking_sources_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.ranking_wizard_ratings
    ADD CONSTRAINT ranking_wizard_ratings_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.raptive_daily
    ADD CONSTRAINT raptive_daily_pkey PRIMARY KEY (date);

ALTER TABLE ONLY public.raptive_dim_daily
    ADD CONSTRAINT raptive_dim_daily_pkey PRIMARY KEY (date, dimension, key);

ALTER TABLE ONLY public.raptive_page_daily
    ADD CONSTRAINT raptive_page_daily_pkey PRIMARY KEY (date, path);

ALTER TABLE ONLY public.raptive_sync_runs
    ADD CONSTRAINT raptive_sync_runs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.roster_players
    ADD CONSTRAINT roster_players_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.roster_snapshots
    ADD CONSTRAINT roster_snapshots_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.rtsports_user_secrets
    ADD CONSTRAINT rtsports_user_secrets_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.rum_vitals
    ADD CONSTRAINT rum_vitals_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.scrape_failures
    ADD CONSTRAINT scrape_failures_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.scrape_jobs
    ADD CONSTRAINT scrape_jobs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.settings_ask_log
    ADD CONSTRAINT settings_ask_log_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.signup_attributions
    ADD CONSTRAINT signup_attributions_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY public.simulation_distributions
    ADD CONSTRAINT simulation_distributions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.snapshot_players
    ADD CONSTRAINT snapshot_players_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.statcast_events
    ADD CONSTRAINT statcast_events_natural_key UNIQUE (game_pk, at_bat_index, pitch_number, batter_mlbam_id);

ALTER TABLE ONLY public.statcast_events
    ADD CONSTRAINT statcast_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.stripe_webhook_events
    ADD CONSTRAINT stripe_webhook_events_pkey PRIMARY KEY (event_id);

ALTER TABLE ONLY public.sync_jobs
    ADD CONSTRAINT sync_jobs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.sync_league_counters
    ADD CONSTRAINT sync_league_counters_pkey PRIMARY KEY (prefix, yy);

ALTER TABLE ONLY public.sync_proposals
    ADD CONSTRAINT sync_proposals_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.sync_waitlist
    ADD CONSTRAINT sync_waitlist_email_provider_sport_key UNIQUE (email, provider, sport);

ALTER TABLE ONLY public.sync_waitlist
    ADD CONSTRAINT sync_waitlist_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.team_manager_history
    ADD CONSTRAINT team_manager_history_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.team_rosters
    ADD CONSTRAINT team_rosters_natural_key UNIQUE (team_id, roster_date, mlbam_id, roster_type);

ALTER TABLE ONLY public.team_rosters
    ADD CONSTRAINT team_rosters_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.team_season_links
    ADD CONSTRAINT team_season_links_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.trade_draft_picks
    ADD CONSTRAINT trade_draft_picks_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.trade_evaluations
    ADD CONSTRAINT trade_evaluations_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.trade_frv_snapshots
    ADD CONSTRAINT trade_frv_snapshots_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.trade_players
    ADD CONSTRAINT trade_players_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.transaction_players
    ADD CONSTRAINT transaction_players_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.user_activity_daily
    ADD CONSTRAINT user_activity_daily_user_id_day_area_pk PRIMARY KEY (user_id, day, area);

ALTER TABLE ONLY public.user_ad_keys
    ADD CONSTRAINT user_ad_keys_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY public.user_discord_links
    ADD CONSTRAINT user_discord_links_discord_user_id_key UNIQUE (discord_user_id);

ALTER TABLE ONLY public.user_discord_links
    ADD CONSTRAINT user_discord_links_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY public.user_prefs
    ADD CONSTRAINT user_prefs_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY public.user_rankings
    ADD CONSTRAINT user_rankings_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_email_unique UNIQUE (email);

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_username_unique UNIQUE (username);

ALTER TABLE ONLY public.votes
    ADD CONSTRAINT votes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.weekly_matchups
    ADD CONSTRAINT weekly_matchups_pkey PRIMARY KEY (id);

ALTER TABLE ONLY public.yahoo_oauth_tokens
    ADD CONSTRAINT yahoo_oauth_tokens_pkey PRIMARY KEY (id);

CREATE INDEX ad_spend_daily_day_idx ON public.ad_spend_daily USING btree (day);

CREATE UNIQUE INDEX ad_spend_daily_key ON public.ad_spend_daily USING btree (day, platform, campaign, COALESCE(ad_id, ''::character varying));

CREATE INDEX admin_audit_log_at_idx ON public.admin_audit_log USING btree (at DESC);

CREATE INDEX admin_audit_log_target_idx ON public.admin_audit_log USING btree (target_type, target_id, at DESC);

CREATE INDEX admin_job_runs_job_idx ON public.admin_job_runs USING btree (job, started_at DESC);

CREATE INDEX admin_job_runs_started_idx ON public.admin_job_runs USING btree (started_at DESC);

CREATE INDEX admin_subscription_events_occurred_idx ON public.admin_subscription_events USING btree (occurred_at DESC);

CREATE INDEX admin_subscription_events_user_idx ON public.admin_subscription_events USING btree (user_id, occurred_at DESC);

CREATE UNIQUE INDEX aging_curves_key_uq ON public.aging_curves USING btree (source, player_type, COALESCE("position", ''::character varying), stat, age);

CREATE INDEX article_views_slug_idx ON public.article_views USING btree (slug);

CREATE INDEX article_views_viewed_at_idx ON public.article_views USING btree (viewed_at);

CREATE INDEX bug_report_images_report_idx ON public.bug_report_images USING btree (report_id, "position");

CREATE INDEX bug_reports_agent_started_idx ON public.bug_reports USING btree (agent_started_at);

CREATE INDEX bug_reports_status_idx ON public.bug_reports USING btree (status, created_at DESC);

CREATE INDEX bug_reports_user_idx ON public.bug_reports USING btree (user_id);

CREATE INDEX checkout_attempts_created_idx ON public.checkout_attempts USING btree (created_at);

CREATE INDEX checkout_attempts_subscription_idx ON public.checkout_attempts USING btree (subscription_id) WHERE (subscription_id IS NOT NULL);

CREATE INDEX checkout_attempts_user_idx ON public.checkout_attempts USING btree (user_id, created_at DESC) WHERE (user_id IS NOT NULL);

CREATE UNIQUE INDEX contributors_user_id_idx ON public.contributors USING btree (user_id) WHERE (user_id IS NOT NULL);

CREATE INDEX conversion_outbox_created_idx ON public.conversion_outbox USING btree (created_at DESC);

CREATE INDEX conversion_outbox_due_idx ON public.conversion_outbox USING btree (next_attempt_at) WHERE ((status)::text = 'pending'::text);

CREATE INDEX conversion_outbox_user_idx ON public.conversion_outbox USING btree (user_id) WHERE (user_id IS NOT NULL);

CREATE INDEX email_category_optouts_user_idx ON public.email_category_optouts USING btree (user_id);

CREATE INDEX email_events_campaign_idx ON public.email_events USING btree (campaign_id) WHERE (campaign_id IS NOT NULL);

CREATE INDEX email_events_resend_id_idx ON public.email_events USING btree (resend_id);

CREATE UNIQUE INDEX email_sends_campaign_id_user_id_key ON public.email_sends USING btree (campaign_id, user_id);

CREATE INDEX email_sends_campaign_idx ON public.email_sends USING btree (campaign_id);

CREATE INDEX email_sends_lower_email_sent_idx ON public.email_sends USING btree (lower(email), sent_at DESC);

CREATE INDEX email_sends_resend_id_idx ON public.email_sends USING btree (resend_id) WHERE (resend_id IS NOT NULL);

CREATE INDEX email_sends_user_sent_idx ON public.email_sends USING btree (user_id, sent_at DESC);

CREATE INDEX grand_prize_activity_daily_league_idx ON public.grand_prize_activity_daily USING btree (league_id, day);

CREATE INDEX grand_prize_awards_user_idx ON public.grand_prize_awards USING btree (user_id, season_year);

CREATE INDEX grand_prize_entries_season_idx ON public.grand_prize_entries USING btree (season_year, status);

CREATE INDEX grand_prize_flags_league_idx ON public.grand_prize_flags USING btree (league_id, season_year);

CREATE INDEX grand_prize_flags_queue_idx ON public.grand_prize_flags USING btree (season_year, status, created_at);

CREATE UNIQUE INDEX grand_prize_flags_ref_idx ON public.grand_prize_flags USING btree (season_year, kind, ref);

CREATE INDEX grand_prize_league_days_index_idx ON public.grand_prize_league_days USING btree (season_year, day, league_index DESC);

CREATE INDEX grand_prize_league_days_league_idx ON public.grand_prize_league_days USING btree (league_id, season_year, day);

CREATE INDEX grand_prize_standings_league_idx ON public.grand_prize_standings USING btree (league_id, season_year, day);

CREATE INDEX grand_prize_standings_rank_idx ON public.grand_prize_standings USING btree (season_year, contest, day, rank);

CREATE INDEX grand_prize_standings_user_idx ON public.grand_prize_standings USING btree (user_id, season_year, day) WHERE (user_id IS NOT NULL);

CREATE UNIQUE INDEX hosted_app_devices_start_token_idx ON public.hosted_app_devices USING btree (push_to_start_token) WHERE (push_to_start_token IS NOT NULL);

CREATE INDEX hosted_app_devices_user_idx ON public.hosted_app_devices USING btree (user_id);

CREATE UNIQUE INDEX hosted_arbitration_identity_idx ON public.hosted_arbitration USING btree (league_id, season, from_franchise_id, player_id);

CREATE INDEX hosted_arbitration_league_season_idx ON public.hosted_arbitration USING btree (league_id, season);

CREATE INDEX hosted_audit_league_idx ON public.hosted_league_audit USING btree (league_id, created_at);

CREATE INDEX hosted_blind_bids_league_team_idx ON public.hosted_blind_bids USING btree (league_id, franchise_id);

CREATE UNIQUE INDEX hosted_blind_bids_lot_team_idx ON public.hosted_blind_bids USING btree (lot_id, franchise_id);

CREATE INDEX hosted_blind_lots_due_idx ON public.hosted_blind_lots USING btree (status, closes_at);

CREATE INDEX hosted_blind_lots_league_idx ON public.hosted_blind_lots USING btree (league_id, season, closes_at);

CREATE UNIQUE INDEX hosted_blind_lots_open_player_idx ON public.hosted_blind_lots USING btree (league_id, player_id) WHERE ((status)::text = 'open'::text);

CREATE INDEX hosted_board_league_idx ON public.hosted_board_posts USING btree (league_id, created_at);

CREATE INDEX hosted_board_parent_idx ON public.hosted_board_posts USING btree (parent_id);

CREATE UNIQUE INDEX hosted_board_votes_idx ON public.hosted_board_votes USING btree (post_id, user_id, option_idx);

CREATE INDEX hosted_box_entries_league_idx ON public.hosted_box_entries USING btree (league_id);

CREATE INDEX hosted_cap_ledger_franchise_idx ON public.hosted_cap_ledger USING btree (franchise_id, season);

CREATE INDEX hosted_chat_channels_discord_idx ON public.hosted_chat_channels USING btree (discord_channel_id) WHERE (discord_channel_id IS NOT NULL);

CREATE INDEX hosted_chat_channels_league_idx ON public.hosted_chat_channels USING btree (league_id, "position");

CREATE UNIQUE INDEX hosted_chat_channels_slug_idx ON public.hosted_chat_channels USING btree (league_id, slug) WHERE (archived_at IS NULL);

CREATE INDEX hosted_chat_draft_idx ON public.hosted_draft_chat USING btree (draft_id, created_at);

CREATE INDEX hosted_chat_reports_content_idx ON public.hosted_chat_reports USING btree (content_kind, content_id);

CREATE UNIQUE INDEX hosted_chat_reports_once_idx ON public.hosted_chat_reports USING btree (reporter_user_id, content_kind, content_id);

CREATE INDEX hosted_chat_reports_status_idx ON public.hosted_chat_reports USING btree (status, created_at);

CREATE INDEX hosted_constitution_versions_league_idx ON public.hosted_constitution_versions USING btree (league_id, version DESC);

CREATE INDEX hosted_contract_history_league_idx ON public.hosted_contract_history USING btree (league_id, at);

CREATE INDEX hosted_contract_history_player_idx ON public.hosted_contract_history USING btree (league_id, player_id, at);

CREATE INDEX hosted_contracts_franchise_idx ON public.hosted_contracts USING btree (franchise_id);

CREATE UNIQUE INDEX hosted_contracts_player_idx ON public.hosted_contracts USING btree (league_id, player_id);

CREATE INDEX hosted_daily_picks_franchise_player_idx ON public.hosted_daily_picks USING btree (franchise_id, player_id);

CREATE INDEX hosted_daily_picks_league_date_idx ON public.hosted_daily_picks USING btree (league_id, game_date);

CREATE INDEX hosted_daily_picks_lock_idx ON public.hosted_daily_picks USING btree (status, lock_at);

CREATE INDEX hosted_day_schedule_date_idx ON public.hosted_day_schedule USING btree (game_date);

CREATE INDEX hosted_discord_guilds_guild_idx ON public.hosted_discord_guilds USING btree (guild_id);

CREATE INDEX hosted_discord_members_team_idx ON public.hosted_discord_members USING btree (league_id, franchise_id);

CREATE INDEX hosted_discord_messages_msg_idx ON public.hosted_discord_messages USING btree (message_id);

CREATE INDEX hosted_discord_messages_ref_idx ON public.hosted_discord_messages USING btree (league_id, kind, ref_id);

CREATE UNIQUE INDEX hosted_draft_reactions_identity_idx ON public.hosted_draft_reactions USING btree (draft_id, target_kind, target_id, emoji, user_id);

CREATE INDEX hosted_drafts_league_idx ON public.hosted_drafts USING btree (league_id);

CREATE UNIQUE INDEX hosted_dues_identity_idx ON public.hosted_dues_ledger USING btree (league_id, franchise_id, season);

CREATE UNIQUE INDEX hosted_events_seq_idx ON public.hosted_draft_events USING btree (draft_id, seq);

CREATE INDEX hosted_faab_franchise_idx ON public.hosted_faab_ledger USING btree (league_id, franchise_id);

CREATE INDEX hosted_faab_franchise_season_idx ON public.hosted_faab_ledger USING btree (league_id, franchise_id, season);

CREATE UNIQUE INDEX hosted_franchises_claim_idx ON public.hosted_franchises USING btree (claim_token);

CREATE INDEX hosted_franchises_league_idx ON public.hosted_franchises USING btree (league_id);

CREATE INDEX hosted_intl_league_idx ON public.hosted_intl_prospects USING btree (league_id);

CREATE INDEX hosted_intl_player_idx ON public.hosted_intl_prospects USING btree (player_id);

CREATE UNIQUE INDEX hosted_keeper_ledger_active_idx ON public.hosted_keeper_ledger USING btree (league_id, player_id, franchise_id) NULLS NOT DISTINCT WHERE active;

CREATE INDEX hosted_keeper_ledger_league_idx ON public.hosted_keeper_ledger USING btree (league_id, player_id);

CREATE INDEX hosted_league_backups_league_idx ON public.hosted_league_backups USING btree (league_id, taken_on DESC);

CREATE INDEX hosted_league_chat_channel_idx ON public.hosted_league_chat USING btree (league_id, channel_id, created_at);

CREATE INDEX hosted_league_chat_discord_msg_idx ON public.hosted_league_chat USING btree (discord_message_id) WHERE (discord_message_id IS NOT NULL);

CREATE INDEX hosted_league_chat_league_idx ON public.hosted_league_chat USING btree (league_id, created_at);

CREATE UNIQUE INDEX hosted_leagues_invite_idx ON public.hosted_leagues USING btree (invite_code);

CREATE INDEX hosted_leagues_league_number_idx ON public.hosted_leagues USING btree (((settings ->> 'leagueNumber'::text)));

CREATE INDEX hosted_leagues_public_idx ON public.hosted_leagues USING btree (visibility, season_year, kind);

CREATE INDEX hosted_lineups_league_idx ON public.hosted_lineups USING btree (league_id, period_key);

CREATE UNIQUE INDEX hosted_lineups_period_idx ON public.hosted_lineups USING btree (franchise_id, period_key);

CREATE UNIQUE INDEX hosted_live_activities_device_draft_idx ON public.hosted_live_activities USING btree (device_id, draft_id);

CREATE INDEX hosted_live_activities_draft_idx ON public.hosted_live_activities USING btree (draft_id);

CREATE UNIQUE INDEX hosted_live_activities_token_idx ON public.hosted_live_activities USING btree (update_token) WHERE (update_token IS NOT NULL);

CREATE INDEX hosted_live_activities_user_idx ON public.hosted_live_activities USING btree (user_id);

CREATE UNIQUE INDEX hosted_matchups_game_idx ON public.hosted_matchups USING btree (league_id, season_year, week, franchise_a, COALESCE(franchise_b, '00000000-0000-0000-0000-000000000000'::uuid));

CREATE INDEX hosted_matchups_league_season_idx ON public.hosted_matchups USING btree (league_id, season_year);

CREATE INDEX hosted_matchups_league_week_idx ON public.hosted_matchups USING btree (league_id, week);

CREATE INDEX hosted_notif_league_type_idx ON public.hosted_notifications USING btree (league_id, type, scheduled_at DESC);

CREATE INDEX hosted_notif_status_idx ON public.hosted_notifications USING btree (status, scheduled_at);

CREATE INDEX hosted_notif_user_league_idx ON public.hosted_notifications USING btree (user_id, league_id, scheduled_at DESC);

CREATE UNIQUE INDEX hosted_picks_identity_idx ON public.hosted_draft_picks USING btree (league_id, season, round, original_franchise_id);

CREATE INDEX hosted_picks_league_idx ON public.hosted_draft_picks USING btree (league_id);

CREATE INDEX hosted_player_values_player_idx ON public.hosted_player_values USING btree (league_id, player_id, as_of);

CREATE INDEX hosted_push_subs_user_idx ON public.hosted_push_subscriptions USING btree (user_id);

CREATE INDEX hosted_push_tokens_user_idx ON public.hosted_push_tokens USING btree (user_id);

CREATE UNIQUE INDEX hosted_queues_identity_idx ON public.hosted_draft_queues USING btree (draft_id, franchise_id);

CREATE INDEX hosted_roster_history_league_franchise_idx ON public.hosted_roster_history USING btree (league_id, franchise_id);

CREATE INDEX hosted_roster_history_league_player_idx ON public.hosted_roster_history USING btree (league_id, player_id);

CREATE INDEX hosted_roster_history_open_idx ON public.hosted_roster_history USING btree (league_id) WHERE (released_on IS NULL);

CREATE INDEX hosted_rosters_franchise_idx ON public.hosted_rosters USING btree (franchise_id);

CREATE UNIQUE INDEX hosted_rosters_franchise_player_idx ON public.hosted_rosters USING btree (league_id, franchise_id, player_id);

CREATE INDEX hosted_rosters_league_player_idx ON public.hosted_rosters USING btree (league_id, player_id);

CREATE INDEX hosted_scoring_date_idx ON public.hosted_scoring_events USING btree (game_date);

CREATE INDEX hosted_scoring_game_pk_idx ON public.hosted_scoring_events USING btree (game_pk) WHERE (game_pk IS NOT NULL);

CREATE UNIQUE INDEX hosted_scoring_key_idx ON public.hosted_scoring_events USING btree (source_event_key);

CREATE INDEX hosted_scoring_player_date_idx ON public.hosted_scoring_events USING btree (player_id, game_date);

CREATE INDEX hosted_scoring_stat_created_idx ON public.hosted_scoring_events USING btree (stat, created_at);

CREATE UNIQUE INDEX hosted_season_archive_season_idx ON public.hosted_season_archive USING btree (league_id, season);

CREATE UNIQUE INDEX hosted_season_history_kind_idx ON public.hosted_season_history USING btree (league_id, season, kind);

CREATE INDEX hosted_selections_draft_player_idx ON public.hosted_draft_selections USING btree (draft_id, player_id);

CREATE INDEX hosted_selections_franchise_idx ON public.hosted_draft_selections USING btree (franchise_id);

CREATE UNIQUE INDEX hosted_selections_franchise_player_idx ON public.hosted_draft_selections USING btree (draft_id, franchise_id, player_id);

CREATE UNIQUE INDEX hosted_selections_pickno_idx ON public.hosted_draft_selections USING btree (draft_id, pick_no);

CREATE UNIQUE INDEX hosted_side_games_entry_idx ON public.hosted_side_games USING btree (league_id, game, key, user_id);

CREATE INDEX hosted_side_games_league_idx ON public.hosted_side_games USING btree (league_id, game);

CREATE INDEX hosted_standings_snapshots_league_date_idx ON public.hosted_standings_snapshots USING btree (league_id, snapshot_date);

CREATE INDEX hosted_team_manager_invites_team_idx ON public.hosted_team_manager_invites USING btree (franchise_id) WHERE (revoked_at IS NULL);

CREATE INDEX hosted_team_managers_league_idx ON public.hosted_team_managers USING btree (league_id);

CREATE UNIQUE INDEX hosted_team_managers_team_user_idx ON public.hosted_team_managers USING btree (franchise_id, user_id);

CREATE INDEX hosted_team_managers_user_idx ON public.hosted_team_managers USING btree (user_id);

CREATE INDEX hosted_trade_flags_league_idx ON public.hosted_trade_flags USING btree (league_id, created_at);

CREATE INDEX hosted_trade_flags_trade_idx ON public.hosted_trade_flags USING btree (trade_id);

CREATE INDEX hosted_trade_snapshots_league_idx ON public.hosted_trade_snapshots USING btree (league_id);

CREATE INDEX hosted_trades_group_idx ON public.hosted_trades USING btree (group_id) WHERE (group_id IS NOT NULL);

CREATE INDEX hosted_trades_league_idx ON public.hosted_trades USING btree (league_id, status);

CREATE INDEX hosted_transactions_claim_ref_idx ON public.hosted_transactions USING btree (((ref ->> 'claimId'::text)));

CREATE INDEX hosted_transactions_league_created_idx ON public.hosted_transactions USING btree (league_id, created_at DESC);

CREATE INDEX hosted_transactions_league_status_idx ON public.hosted_transactions USING btree (league_id, status);

CREATE INDEX hosted_transactions_trade_ref_idx ON public.hosted_transactions USING btree (((ref ->> 'tradeId'::text)));

CREATE INDEX hosted_user_blocks_blocked_idx ON public.hosted_user_blocks USING btree (blocked_user_id);

CREATE UNIQUE INDEX hosted_user_blocks_pair_idx ON public.hosted_user_blocks USING btree (blocker_user_id, blocked_user_id);

CREATE INDEX hosted_waivers_league_idx ON public.hosted_waiver_claims USING btree (league_id, status, process_after);

CREATE UNIQUE INDEX hosted_waivers_unique_pending_idx ON public.hosted_waiver_claims USING btree (league_id, franchise_id, player_id) WHERE ((status)::text = 'pending'::text);

CREATE UNIQUE INDEX idx_aging_curves_unique ON public.aging_curves USING btree (player_type, "position", stat, age);

CREATE UNIQUE INDEX idx_archetype_player_season_type ON public.archetype_assignments USING btree (player_id, season, player_type);

CREATE INDEX idx_archetype_season ON public.archetype_assignments USING btree (season);

CREATE INDEX idx_article_comments_slug ON public.article_comments USING btree (slug, created_at);

CREATE INDEX idx_article_comments_user ON public.article_comments USING btree (user_id, created_at);

CREATE INDEX idx_blurb_history_edited_at ON public.ranking_entry_blurb_history USING btree (edited_at);

CREATE INDEX idx_blurb_history_entry ON public.ranking_entry_blurb_history USING btree (entry_id);

CREATE INDEX idx_bt_engine_season ON public.backtest_results USING btree (engine_version, season);

CREATE INDEX idx_cap_adjustments_connection ON public.league_cap_adjustments USING btree (league_connection_id);

CREATE INDEX idx_cap_adjustments_team_season ON public.league_cap_adjustments USING btree (league_connection_id, team_id, season);

CREATE INDEX idx_cap_audit_connection_created ON public.league_cap_audit USING btree (league_connection_id, created_at DESC);

CREATE INDEX idx_cap_contracts_connection ON public.league_player_contracts USING btree (league_connection_id);

CREATE INDEX idx_cap_contracts_team ON public.league_player_contracts USING btree (league_connection_id, team_id);

CREATE INDEX idx_cbs_secrets_user ON public.cbs_user_secrets USING btree (user_id);

CREATE UNIQUE INDEX idx_centroid_type_id_season ON public.archetype_centroids USING btree (player_type, archetype_id, season, model_version);

CREATE INDEX idx_community_trade_players_player ON public.community_trade_players USING btree (player_id);

CREATE INDEX idx_community_trade_players_trade ON public.community_trade_players USING btree (trade_id);

CREATE INDEX idx_community_trade_votes_trade ON public.community_trade_votes USING btree (trade_id);

CREATE UNIQUE INDEX idx_community_trade_votes_unique ON public.community_trade_votes USING btree (trade_id, user_id);

CREATE INDEX idx_community_trades_active ON public.community_trades USING btree (is_active);

CREATE INDEX idx_community_trades_created ON public.community_trades USING btree (created_at);

CREATE INDEX idx_community_trades_user ON public.community_trades USING btree (user_id);

CREATE INDEX idx_consensus_snapshots_date ON public.consensus_snapshots USING btree (snapshot_date);

CREATE INDEX idx_consensus_snapshots_mode ON public.consensus_snapshots USING btree (mode);

CREATE INDEX idx_consensus_snapshots_mode_date ON public.consensus_snapshots USING btree (mode, snapshot_date DESC);

CREATE INDEX idx_consensus_snapshots_player ON public.consensus_snapshots USING btree (player_id);

CREATE INDEX idx_consensus_snapshots_player_mode_date ON public.consensus_snapshots USING btree (player_id, mode, snapshot_date);

CREATE INDEX idx_dcs_team_season ON public.depth_chart_shares USING btree (team_id, season);

CREATE UNIQUE INDEX idx_dcs_unique ON public.depth_chart_shares USING btree (team_id, season, position_role, mlbam_id);

CREATE INDEX idx_draft_connection ON public.draft_results USING btree (league_connection_id);

CREATE INDEX idx_draft_prospects_player ON public.draft_prospects USING btree (player_id);

CREATE INDEX idx_draft_prospects_year_consensus_rank ON public.draft_prospects USING btree (year, consensus_rank);

CREATE INDEX idx_draft_prospects_year_fr_rank ON public.draft_prospects USING btree (year, fr_rank);

CREATE UNIQUE INDEX idx_draft_prospects_year_slug ON public.draft_prospects USING btree (year, slug);

CREATE INDEX idx_draft_round ON public.draft_results USING btree (round);

CREATE INDEX idx_draft_team ON public.draft_results USING btree (team_key);

CREATE INDEX idx_email_clicks_campaign ON public.email_clicks USING btree (campaign_id, clicked_at);

CREATE INDEX idx_email_clicks_user ON public.email_clicks USING btree (user_id);

CREATE INDEX idx_espn_secrets_user ON public.espn_user_secrets USING btree (user_id);

CREATE INDEX idx_experiment_events_created ON public.experiment_events USING btree (created_at);

CREATE INDEX idx_experiment_events_event ON public.experiment_events USING btree (event);

CREATE INDEX idx_experiment_events_exp_variant ON public.experiment_events USING btree (experiment, variant_key);

CREATE UNIQUE INDEX idx_ext_proj_player_season_system ON public.external_projections USING btree (player_id, season, projection_system);

CREATE INDEX idx_ext_proj_season ON public.external_projections USING btree (season);

CREATE INDEX idx_ext_proj_system ON public.external_projections USING btree (projection_system);

CREATE INDEX idx_fantrax_league_api_keys_league ON public.fantrax_league_api_keys USING btree (provider_league_id);

CREATE INDEX idx_fantrax_secrets_user ON public.fantrax_user_secrets USING btree (user_id);

CREATE INDEX idx_games_season_date ON public.mlb_games USING btree (season, game_date);

CREATE INDEX idx_games_venue ON public.mlb_games USING btree (venue_id);

CREATE INDEX idx_group_teams_group ON public.league_group_teams USING btree (league_group_id);

CREATE INDEX idx_hist_entries_list ON public.historical_ranking_entries USING btree (list_id);

CREATE INDEX idx_hist_entries_mlbam ON public.historical_ranking_entries USING btree (mlbam_id);

CREATE INDEX idx_hist_entries_player ON public.historical_ranking_entries USING btree (player_id);

CREATE INDEX idx_hist_lists_season_type ON public.historical_ranking_lists USING btree (season, list_type, scoring, position_scope);

CREATE UNIQUE INDEX idx_hist_lists_unique ON public.historical_ranking_lists USING btree (source_key, COALESCE(expert, ''::character varying), list_type, scoring, position_scope, season, as_of_date, url);

CREATE INDEX idx_hist_proj_mlbam ON public.historical_projections USING btree (mlbam_id);

CREATE INDEX idx_hist_proj_player ON public.historical_projections USING btree (player_id);

CREATE INDEX idx_hist_proj_season_system ON public.historical_projections USING btree (season, system, capture);

CREATE UNIQUE INDEX idx_hist_proj_unique ON public.historical_projections USING btree (season, system, capture, player_type, player_key);

CREATE UNIQUE INDEX idx_hitter_stats_player_season ON public.hitter_season_stats USING btree (player_id, season, source);

CREATE INDEX idx_hitter_stats_season ON public.hitter_season_stats USING btree (season);

CREATE INDEX idx_id_map_internal ON public.player_id_map USING btree (internal_player_id);

CREATE UNIQUE INDEX idx_id_map_mlbam ON public.player_id_map USING btree (mlbam_id);

CREATE INDEX idx_league_connections_group ON public.league_connections USING btree (league_group_id);

CREATE INDEX idx_league_connections_provider ON public.league_connections USING btree (provider);

CREATE INDEX idx_league_connections_provider_league ON public.league_connections USING btree (provider, provider_league_id);

CREATE INDEX idx_league_connections_user ON public.league_connections USING btree (user_id);

CREATE INDEX idx_league_groups_user ON public.league_groups USING btree (user_id);

CREATE INDEX idx_league_invites_connection ON public.league_invites USING btree (league_connection_id);

CREATE INDEX idx_league_members_user ON public.league_members USING btree (user_id) WHERE ((status)::text = 'active'::text);

CREATE INDEX idx_league_trade_votes_trade ON public.league_trade_votes USING btree (trade_id);

CREATE UNIQUE INDEX idx_league_trade_votes_unique ON public.league_trade_votes USING btree (trade_id, user_id);

CREATE INDEX idx_lineups_date ON public.mlb_lineups USING btree (game_date);

CREATE INDEX idx_lineups_player ON public.mlb_lineups USING btree (mlbam_id, game_date);

CREATE UNIQUE INDEX idx_lineups_unique ON public.mlb_lineups USING btree (game_pk, team_id, mlbam_id);

CREATE INDEX idx_manager_history_manager ON public.team_manager_history USING btree (manager_id);

CREATE INDEX idx_manager_history_team ON public.team_manager_history USING btree (league_group_team_id);

CREATE INDEX idx_managers_group ON public.managers USING btree (league_group_id);

CREATE INDEX idx_managers_provider ON public.managers USING btree (provider_manager_id);

CREATE INDEX idx_managers_yahoo_guid ON public.managers USING btree (yahoo_guid);

CREATE INDEX idx_matchups_connection ON public.weekly_matchups USING btree (league_connection_id);

CREATE INDEX idx_matchups_team1 ON public.weekly_matchups USING btree (team1_key);

CREATE INDEX idx_matchups_team2 ON public.weekly_matchups USING btree (team2_key);

CREATE INDEX idx_matchups_week ON public.weekly_matchups USING btree (week);

CREATE UNIQUE INDEX idx_milb_stats_player_season_level ON public.minor_league_stats USING btree (player_id, season, level, source);

CREATE INDEX idx_milb_stats_season ON public.minor_league_stats USING btree (season);

CREATE UNIQUE INDEX idx_mle_unique ON public.mle_factors USING btree (from_level, to_level, component, player_type, fit_version);

CREATE UNIQUE INDEX idx_model_coeff_name_version_stat ON public.model_coefficients USING btree (model_name, model_version, target_stat);

CREATE INDEX idx_newsletter_confirmed ON public.newsletter_subscribers USING btree (confirmed_at);

CREATE INDEX idx_ownership_entries_player ON public.ownership_entries USING btree (player_id);

CREATE INDEX idx_ownership_entries_scrape_job ON public.ownership_entries USING btree (scrape_job_id);

CREATE INDEX idx_ownership_entries_source ON public.ownership_entries USING btree (source_id);

CREATE INDEX idx_ownership_history_date ON public.ownership_history USING btree (scraped_at);

CREATE INDEX idx_ownership_history_player ON public.ownership_history USING btree (player_id);

CREATE INDEX idx_ownership_history_player_source_date ON public.ownership_history USING btree (player_id, source_id, scraped_at);

CREATE INDEX idx_ownership_history_source ON public.ownership_history USING btree (source_id);

CREATE UNIQUE INDEX idx_park_factors_team_season ON public.park_factors USING btree (team, season);

CREATE INDEX idx_pcs_season_level ON public.player_component_seasons USING btree (season, level);

CREATE UNIQUE INDEX idx_pcs_unique ON public.player_component_seasons USING btree (mlbam_id, season, level, player_type, source);

CREATE UNIQUE INDEX idx_pf2_unique ON public.park_factors_v2 USING btree (venue_id, season, level, component, handedness);

CREATE UNIQUE INDEX idx_pitcher_stats_player_season ON public.pitcher_season_stats USING btree (player_id, season, source);

CREATE INDEX idx_pitcher_stats_season ON public.pitcher_season_stats USING btree (season);

CREATE INDEX idx_player_name_mappings_player ON public.player_name_mappings USING btree (player_id);

CREATE UNIQUE INDEX idx_player_name_mappings_scraped_unique ON public.player_name_mappings USING btree (scraped_name);

CREATE INDEX idx_player_stats_connection ON public.player_season_stats USING btree (league_connection_id);

CREATE INDEX idx_player_stats_player ON public.player_season_stats USING btree (yahoo_player_id);

CREATE UNIQUE INDEX idx_po_unique ON public.prospect_outcomes USING btree (mlbam_id, season, model_version);

CREATE INDEX idx_pr_snapshots_connection_date ON public.power_ranking_snapshots USING btree (league_connection_id, snapshot_date);

CREATE INDEX idx_pr_snapshots_team_date_mode ON public.power_ranking_snapshots USING btree (team_id, snapshot_date, mode);

CREATE UNIQUE INDEX idx_projections_player_season_years ON public.player_projections USING btree (player_id, season, years_of_projection, model_version);

CREATE INDEX idx_projections_season ON public.player_projections USING btree (season);

CREATE INDEX idx_projections_season_week ON public.player_projections USING btree (season, week);

CREATE INDEX idx_projections_type ON public.player_projections USING btree (player_type);

CREATE UNIQUE INDEX idx_psnap_internal_week_unique ON public.projection_snapshots USING btree (season, system, snapshot_date, internal_player_id, player_type, week) WHERE ((internal_player_id IS NOT NULL) AND (week IS NOT NULL));

CREATE INDEX idx_psnap_season_system ON public.projection_snapshots USING btree (season, system);

CREATE UNIQUE INDEX idx_psnap_unique ON public.projection_snapshots USING btree (season, system, snapshot_date, mlbam_id, player_type);

CREATE INDEX idx_ptxn_mlbam_date ON public.player_transactions USING btree (mlbam_id, date);

CREATE UNIQUE INDEX idx_ptxn_transaction_id ON public.player_transactions USING btree (transaction_id);

CREATE INDEX idx_publish_snapshots_published_at ON public.ranking_publish_snapshots USING btree (published_at);

CREATE INDEX idx_publish_snapshots_source ON public.ranking_publish_snapshots USING btree (source_id);

CREATE INDEX idx_ranking_entries_mode ON public.ranking_entries USING btree (mode);

CREATE INDEX idx_ranking_entries_player ON public.ranking_entries USING btree (player_id);

CREATE INDEX idx_ranking_entries_scrape_job ON public.ranking_entries USING btree (scrape_job_id);

CREATE INDEX idx_ranking_entries_source ON public.ranking_entries USING btree (source_id);

CREATE UNIQUE INDEX idx_ranking_entries_source_player_mode ON public.ranking_entries USING btree (source_id, player_id, mode);

CREATE INDEX idx_ranking_history_date ON public.ranking_history USING btree (scraped_at);

CREATE INDEX idx_ranking_history_player ON public.ranking_history USING btree (player_id);

CREATE INDEX idx_ranking_history_player_mode_scraped ON public.ranking_history USING btree (player_id, mode, scraped_at);

CREATE INDEX idx_ranking_history_source ON public.ranking_history USING btree (source_id);

CREATE INDEX idx_ranking_history_source_scraped ON public.ranking_history USING btree (source_id, scraped_at DESC);

CREATE INDEX idx_ranking_sources_user ON public.ranking_sources USING btree (user_id);

CREATE UNIQUE INDEX idx_ranking_sources_user_slug ON public.ranking_sources USING btree (user_id, slug) WHERE (user_id IS NOT NULL);

CREATE INDEX idx_ranking_wizard_ratings_source ON public.ranking_wizard_ratings USING btree (source_id);

CREATE UNIQUE INDEX idx_ranking_wizard_ratings_source_player ON public.ranking_wizard_ratings USING btree (source_id, player_id);

CREATE INDEX idx_roster_players_player ON public.roster_players USING btree (player_id);

CREATE INDEX idx_roster_players_roster ON public.roster_players USING btree (league_roster_id);

CREATE INDEX idx_rosters_connection ON public.league_rosters USING btree (league_connection_id);

CREATE INDEX idx_rtsports_secrets_user ON public.rtsports_user_secrets USING btree (user_id);

CREATE INDEX idx_scrape_failures_failed_at ON public.scrape_failures USING btree (failed_at);

CREATE INDEX idx_scrape_failures_source ON public.scrape_failures USING btree (source_id);

CREATE INDEX idx_scrape_jobs_source_status_created ON public.scrape_jobs USING btree (source_id, status, created_at DESC);

CREATE INDEX idx_season_links_connection ON public.team_season_links USING btree (league_connection_id);

CREATE INDEX idx_season_links_group_team ON public.team_season_links USING btree (league_group_team_id);

CREATE UNIQUE INDEX idx_sim_dist_player_season_years ON public.simulation_distributions USING btree (player_id, season, years_of_projection, model_version);

CREATE INDEX idx_sim_dist_season ON public.simulation_distributions USING btree (season);

CREATE INDEX idx_snapshot_players_player ON public.snapshot_players USING btree (player_id);

CREATE INDEX idx_snapshot_players_snapshot ON public.snapshot_players USING btree (snapshot_id);

CREATE INDEX idx_snapshots_connection_date ON public.roster_snapshots USING btree (league_connection_id, snapshot_date);

CREATE INDEX idx_snapshots_team_date ON public.roster_snapshots USING btree (team_id, snapshot_date);

CREATE INDEX idx_standings_connection ON public.league_standings USING btree (league_connection_id);

CREATE INDEX idx_standings_team ON public.league_standings USING btree (team_key);

CREATE INDEX idx_statcast_events_batter_season ON public.statcast_events USING btree (batter_mlbam_id, season);

CREATE INDEX idx_statcast_events_game ON public.statcast_events USING btree (game_pk);

CREATE INDEX idx_statcast_events_pitcher_season ON public.statcast_events USING btree (pitcher_mlbam_id, season);

CREATE INDEX idx_statcast_events_season_level ON public.statcast_events USING btree (season, level);

CREATE INDEX idx_sync_jobs_connection ON public.sync_jobs USING btree (league_connection_id);

CREATE INDEX idx_sync_jobs_date ON public.sync_jobs USING btree (snapshot_date);

CREATE INDEX idx_team_rosters_player_season ON public.team_rosters USING btree (mlbam_id, season);

CREATE INDEX idx_team_rosters_season_date ON public.team_rosters USING btree (season, roster_date);

CREATE INDEX idx_trade_evaluations_created ON public.trade_evaluations USING btree (created_at);

CREATE INDEX idx_trade_frv_snapshots_date ON public.trade_frv_snapshots USING btree (snapshot_date);

CREATE INDEX idx_trade_frv_snapshots_trade ON public.trade_frv_snapshots USING btree (trade_id);

CREATE INDEX idx_trade_picks_trade ON public.trade_draft_picks USING btree (trade_id);

CREATE INDEX idx_trade_players_player ON public.trade_players USING btree (player_id);

CREATE INDEX idx_trade_players_trade ON public.trade_players USING btree (trade_id);

CREATE INDEX idx_trades_connection ON public.league_trades USING btree (league_connection_id);

CREATE INDEX idx_trades_source ON public.league_trades USING btree (source);

CREATE INDEX idx_trades_timestamp ON public.league_trades USING btree ("timestamp");

CREATE INDEX idx_transaction_players_player ON public.transaction_players USING btree (player_id);

CREATE INDEX idx_transaction_players_transaction ON public.transaction_players USING btree (transaction_id);

CREATE INDEX idx_transactions_connection ON public.league_transactions USING btree (league_connection_id);

CREATE INDEX idx_transactions_team ON public.league_transactions USING btree (team_key);

CREATE INDEX idx_transactions_timestamp ON public.league_transactions USING btree ("timestamp");

CREATE INDEX idx_user_activity_daily_day ON public.user_activity_daily USING btree (day);

CREATE INDEX idx_users_last_active ON public.users USING btree (last_active_at);

CREATE INDEX idx_yahoo_tokens_user ON public.yahoo_oauth_tokens USING btree (user_id);

CREATE INDEX league_activity_daily_day_idx ON public.league_activity_daily USING btree (day);

CREATE INDEX league_activity_daily_user_idx ON public.league_activity_daily USING btree (user_id, league_id) WHERE (user_id IS NOT NULL);

CREATE INDEX league_activity_events_league_idx ON public.league_activity_events USING btree (league_id, created_at DESC);

CREATE INDEX league_activity_events_user_idx ON public.league_activity_events USING btree (user_id, created_at DESC) WHERE (user_id IS NOT NULL);

CREATE UNIQUE INDEX league_connections_user_provider_league_sport_uq ON public.league_connections USING btree (user_id, provider, provider_league_id, sport);

CREATE INDEX league_draft_profiles_fitted_at_idx ON public.league_draft_profiles USING btree (connection_id, fitted_at DESC);

CREATE INDEX league_draft_results_connection_season_idx ON public.league_draft_results USING btree (connection_id, season DESC);

CREATE INDEX league_keeper_projections_league_idx ON public.league_keeper_projections USING btree (league_connection_id);

CREATE INDEX league_metrics_daily_day_idx ON public.league_metrics_daily USING btree (day);

CREATE INDEX league_pro_purchases_league_idx ON public.league_pro_purchases USING btree (league_id);

CREATE UNIQUE INDEX league_pro_purchases_one_open_idx ON public.league_pro_purchases USING btree (league_id) WHERE ((status)::text = 'pending'::text);

CREATE INDEX league_pro_purchases_payment_idx ON public.league_pro_purchases USING btree (stripe_payment_intent_id);

CREATE UNIQUE INDEX league_pro_purchases_session_idx ON public.league_pro_purchases USING btree (stripe_session_id);

CREATE INDEX league_pro_seats_league_idx ON public.league_pro_seats USING btree (league_id);

CREATE UNIQUE INDEX league_pro_seats_purchase_user_idx ON public.league_pro_seats USING btree (purchase_id, user_id);

CREATE INDEX league_pro_seats_user_idx ON public.league_pro_seats USING btree (user_id, ends_at) WHERE (revoked_at IS NULL);

CREATE INDEX league_pro_subscriptions_league_idx ON public.league_pro_subscriptions USING btree (league_id);

CREATE UNIQUE INDEX league_pro_subscriptions_one_live_idx ON public.league_pro_subscriptions USING btree (league_id) WHERE ((status)::text = ANY ((ARRAY['active'::character varying, 'past_due'::character varying])::text[]));

CREATE UNIQUE INDEX league_pro_subscriptions_one_open_idx ON public.league_pro_subscriptions USING btree (league_id) WHERE ((status)::text = 'pending'::text);

CREATE UNIQUE INDEX league_pro_subscriptions_session_idx ON public.league_pro_subscriptions USING btree (stripe_session_id);

CREATE UNIQUE INDEX league_pro_subscriptions_stripe_idx ON public.league_pro_subscriptions USING btree (stripe_subscription_id) WHERE (stripe_subscription_id IS NOT NULL);

CREATE INDEX league_raptive_period_league_idx ON public.league_raptive_period USING btree (league_id, period_end);

CREATE UNIQUE INDEX league_raptive_period_url_idx ON public.league_raptive_period USING btree (period_start, period_end, url);

CREATE INDEX marketing_touches_occurred_idx ON public.marketing_touches USING btree (occurred_at);

CREATE INDEX marketing_touches_user_idx ON public.marketing_touches USING btree (user_id, occurred_at DESC) WHERE (user_id IS NOT NULL);

CREATE INDEX marketing_touches_vid_idx ON public.marketing_touches USING btree (vid, occurred_at DESC);

CREATE UNIQUE INDEX mlb_fa_deals_feed_txn_idx ON public.mlb_fa_deals USING btree (feed_transaction_id) WHERE (feed_transaction_id IS NOT NULL);

CREATE INDEX mlb_fa_deals_offseason_idx ON public.mlb_fa_deals USING btree (offseason, kind);

CREATE UNIQUE INDEX mlb_fa_deals_player_club_idx ON public.mlb_fa_deals USING btree (offseason, kind, mlbam_id, new_club) WHERE (mlbam_id IS NOT NULL);

CREATE UNIQUE INDEX mlb_fa_pool_feed_txn_idx ON public.mlb_fa_pool USING btree (feed_transaction_id, mlbam_id);

CREATE INDEX mlb_fa_pool_offseason_idx ON public.mlb_fa_pool USING btree (offseason, how);

CREATE INDEX mlb_fa_pool_player_idx ON public.mlb_fa_pool USING btree (mlbam_id, date);

CREATE INDEX mlb_fa_trades_offseason_idx ON public.mlb_fa_trades USING btree (offseason, date DESC);

CREATE UNIQUE INDEX mlb_free_agency_proposals_pending_deal_idx ON public.mlb_free_agency_proposals USING btree (deal_id) WHERE (((status)::text = 'pending'::text) AND (deal_id IS NOT NULL));

CREATE UNIQUE INDEX mlb_free_agency_proposals_pending_reported_idx ON public.mlb_free_agency_proposals USING btree (player_key, to_club) WHERE (((status)::text = 'pending'::text) AND ((kind)::text = 'reported'::text));

CREATE INDEX mlb_free_agency_proposals_status_idx ON public.mlb_free_agency_proposals USING btree (status, created_at DESC);

CREATE INDEX mock_drafts_created_idx ON public.mock_drafts USING btree (created_at);

CREATE INDEX mock_drafts_user_idx ON public.mock_drafts USING btree (user_id);

CREATE INDEX platform_waitlist_created_idx ON public.platform_waitlist USING btree (created_at);

CREATE UNIQUE INDEX platform_waitlist_email_key ON public.platform_waitlist USING btree (email);

CREATE INDEX player_news_player_published_idx ON public.player_news USING btree (player_id, published_at DESC);

CREATE INDEX player_news_published_idx ON public.player_news USING btree (published_at DESC);

CREATE UNIQUE INDEX player_news_source_external_idx ON public.player_news USING btree (source, external_id);

CREATE INDEX player_notes_created_idx ON public.player_notes USING btree (created_at DESC);

CREATE INDEX player_notes_player_date_idx ON public.player_notes USING btree (player_id, note_date DESC);

CREATE INDEX player_notes_status_idx ON public.player_notes USING btree (status, created_at DESC);

CREATE UNIQUE INDEX player_notes_trigger_key_idx ON public.player_notes USING btree (trigger_key);

CREATE INDEX player_position_eligibility_season_profile_idx ON public.player_position_eligibility USING btree (season, profile);

CREATE INDEX player_position_games_season_idx ON public.player_position_games USING btree (season, level);

CREATE INDEX player_ratings_player_mode_idx ON public.player_ratings USING btree (player_id, mode);

CREATE INDEX player_search_selections_sport_day_idx ON public.player_search_selections USING btree (sport, day);

CREATE INDEX players_fangraphs_id_idx ON public.players USING btree (fangraphs_id) WHERE (fangraphs_id IS NOT NULL);

CREATE INDEX players_level_idx ON public.players USING btree (level) WHERE (level IS NOT NULL);

CREATE INDEX players_lower_name_idx ON public.players USING btree (lower((name)::text));

CREATE INDEX players_mlbam_id_idx ON public.players USING btree (mlbam_id) WHERE (mlbam_id IS NOT NULL);

CREATE INDEX players_rookie_class_idx ON public.players USING btree (rookie_class) WHERE (rookie_class IS NOT NULL);

CREATE INDEX players_roster_source_idx ON public.players USING btree (roster_source) WHERE (roster_source IS NOT NULL);

CREATE UNIQUE INDEX players_sleeper_id_uniq ON public.players USING btree (sleeper_id) WHERE (sleeper_id IS NOT NULL);

CREATE INDEX players_sport_idx ON public.players USING btree (sport);

CREATE INDEX players_sport_retired_prospect_idx ON public.players USING btree (sport, retired, is_prospect);

CREATE INDEX power_rankings_voter_mode_idx ON public.power_rankings USING btree (voter_id, mode);

CREATE INDEX prospect_org_ranks_player_idx ON public.prospect_org_ranks USING btree (player_id);

CREATE INDEX provider_player_ids_player_idx ON public.provider_player_ids USING btree (player_id);

CREATE INDEX raptive_page_daily_article_idx ON public.raptive_page_daily USING btree (article_slug, date) WHERE (article_slug IS NOT NULL);

CREATE INDEX raptive_page_daily_league_idx ON public.raptive_page_daily USING btree (league_id, date) WHERE (league_id IS NOT NULL);

CREATE INDEX raptive_sync_runs_started_idx ON public.raptive_sync_runs USING btree (started_at DESC);

CREATE INDEX rum_vitals_created_idx ON public.rum_vitals USING btree (created_at);

CREATE INDEX rum_vitals_metric_created_idx ON public.rum_vitals USING btree (metric, created_at);

CREATE INDEX settings_ask_log_created_idx ON public.settings_ask_log USING btree (created_at DESC);

CREATE INDEX settings_ask_log_outcome_idx ON public.settings_ask_log USING btree (outcome, created_at DESC);

CREATE INDEX stripe_webhook_events_received_at_idx ON public.stripe_webhook_events USING btree (received_at);

CREATE UNIQUE INDEX sync_proposals_player_field_source_uniq ON public.sync_proposals USING btree (player_id, field_name, source);

CREATE INDEX sync_proposals_status_idx ON public.sync_proposals USING btree (status);

CREATE INDEX sync_waitlist_provider_idx ON public.sync_waitlist USING btree (provider, sport, created_at);

CREATE UNIQUE INDEX uq_cap_settings_connection ON public.league_cap_settings USING btree (league_connection_id);

CREATE UNIQUE INDEX uq_fantrax_league_api_keys_user_league ON public.fantrax_league_api_keys USING btree (user_id, provider_league_id);

CREATE UNIQUE INDEX uq_league_connections_league_number ON public.league_connections USING btree (league_number);

CREATE UNIQUE INDEX uq_league_invites_token ON public.league_invites USING btree (token);

CREATE UNIQUE INDEX uq_league_members_connection_team_active ON public.league_members USING btree (league_connection_id, team_id) WHERE ((team_id IS NOT NULL) AND ((status)::text = 'active'::text));

CREATE UNIQUE INDEX uq_league_members_connection_user ON public.league_members USING btree (league_connection_id, user_id);

CREATE UNIQUE INDEX uq_league_rosters_connection_team ON public.league_rosters USING btree (league_connection_id, team_id);

CREATE UNIQUE INDEX uq_pr_snapshots_connection_date_team_mode ON public.power_ranking_snapshots USING btree (league_connection_id, snapshot_date, team_id, mode);

CREATE UNIQUE INDEX uq_snapshots_connection_date_team ON public.roster_snapshots USING btree (league_connection_id, snapshot_date, team_id);

CREATE INDEX user_ad_keys_updated_idx ON public.user_ad_keys USING btree (updated_at);

CREATE INDEX users_stripe_customer_id_idx ON public.users USING btree (stripe_customer_id) WHERE (stripe_customer_id IS NOT NULL);

CREATE INDEX users_subscription_status_idx ON public.users USING btree (subscription_status) WHERE (subscription_status IS NOT NULL);

CREATE INDEX votes_created_at_idx ON public.votes USING btree (created_at);

CREATE INDEX votes_loser_id_idx ON public.votes USING btree (loser_id);

CREATE INDEX votes_voter_id_idx ON public.votes USING btree (voter_id) WHERE (voter_id IS NOT NULL);

CREATE INDEX votes_winner_id_idx ON public.votes USING btree (winner_id);

CREATE UNIQUE INDEX weekly_matchups_connection_week_teams_uq ON public.weekly_matchups USING btree (league_connection_id, week, team1_key, team2_key);

CREATE FUNCTION public.assign_sync_league_number() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
BEGIN
  NEW.league_number := next_sync_league_number(NEW.sport);
  RETURN NEW;
END;
$$;

CREATE FUNCTION public.next_sync_league_number(league_sport text, at_time timestamp with time zone DEFAULT now()) RETURNS character varying
    LANGUAGE sql
    SET search_path TO 'public'
    AS $$
  INSERT INTO sync_league_counters AS c (prefix, yy, last_number)
  VALUES (
    CASE WHEN league_sport = 'football' THEN 'SMF' ELSE 'SMB' END,
    to_char(at_time AT TIME ZONE 'America/Los_Angeles', 'YY')::smallint,
    1
  )
  ON CONFLICT (prefix, yy) DO UPDATE SET last_number = c.last_number + 1
  RETURNING c.prefix || lpad(c.yy::text, 2, '0') || lpad(c.last_number::text, 5, '0');
$$;

CREATE TRIGGER trg_assign_sync_league_number BEFORE INSERT ON public.league_connections FOR EACH ROW WHEN (((new.league_number IS NULL) AND new.is_active)) EXECUTE FUNCTION public.assign_sync_league_number();

ALTER TABLE ONLY public.archetype_assignments
    ADD CONSTRAINT archetype_assignments_player_id_players_id_fk FOREIGN KEY (player_id) REFERENCES public.players(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.article_comments
    ADD CONSTRAINT article_comments_parent_id_article_comments_id_fk FOREIGN KEY (parent_id) REFERENCES public.article_comments(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.article_comments
    ADD CONSTRAINT article_comments_user_id_users_id_fk FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.bug_report_images
    ADD CONSTRAINT bug_report_images_report_id_fkey FOREIGN KEY (report_id) REFERENCES public.bug_reports(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.cbs_user_secrets
    ADD CONSTRAINT cbs_user_secrets_user_id_users_id_fk FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.community_trade_players
    ADD CONSTRAINT community_trade_players_trade_id_community_trades_id_fk FOREIGN KEY (trade_id) REFERENCES public.community_trades(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.community_trade_votes
    ADD CONSTRAINT community_trade_votes_trade_id_community_trades_id_fk FOREIGN KEY (trade_id) REFERENCES public.community_trades(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.community_trade_votes
    ADD CONSTRAINT community_trade_votes_user_id_users_id_fk FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.community_trades
    ADD CONSTRAINT community_trades_user_id_users_id_fk FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.consensus_snapshots
    ADD CONSTRAINT consensus_snapshots_player_id_players_id_fk FOREIGN KEY (player_id) REFERENCES public.players(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.contributors
    ADD CONSTRAINT contributors_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.draft_prospects
    ADD CONSTRAINT draft_prospects_player_id_players_id_fk FOREIGN KEY (player_id) REFERENCES public.players(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.draft_results
    ADD CONSTRAINT draft_results_league_connection_id_league_connections_id_fk FOREIGN KEY (league_connection_id) REFERENCES public.league_connections(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.espn_user_secrets
    ADD CONSTRAINT espn_user_secrets_user_id_users_id_fk FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.external_projections
    ADD CONSTRAINT external_projections_player_id_players_id_fk FOREIGN KEY (player_id) REFERENCES public.players(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.fantrax_league_api_keys
    ADD CONSTRAINT fantrax_league_api_keys_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.fantrax_user_secrets
    ADD CONSTRAINT fantrax_user_secrets_user_id_users_id_fk FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.historical_projections
    ADD CONSTRAINT historical_projections_player_id_fkey FOREIGN KEY (player_id) REFERENCES public.players(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.historical_ranking_entries
    ADD CONSTRAINT historical_ranking_entries_list_id_fkey FOREIGN KEY (list_id) REFERENCES public.historical_ranking_lists(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.historical_ranking_entries
    ADD CONSTRAINT historical_ranking_entries_player_id_fkey FOREIGN KEY (player_id) REFERENCES public.players(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.hitter_season_stats
    ADD CONSTRAINT hitter_season_stats_player_id_players_id_fk FOREIGN KEY (player_id) REFERENCES public.players(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.hosted_constitution_versions
    ADD CONSTRAINT hosted_constitution_versions_league_id_fkey FOREIGN KEY (league_id) REFERENCES public.hosted_leagues(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.league_activity_events
    ADD CONSTRAINT league_activity_events_league_id_fkey FOREIGN KEY (league_id) REFERENCES public.hosted_leagues(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.league_activity_events
    ADD CONSTRAINT league_activity_events_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.league_cap_adjustments
    ADD CONSTRAINT league_cap_adjustments_league_connection_id_league_connections_ FOREIGN KEY (league_connection_id) REFERENCES public.league_connections(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.league_cap_audit
    ADD CONSTRAINT league_cap_audit_actor_user_id_fkey FOREIGN KEY (actor_user_id) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.league_cap_audit
    ADD CONSTRAINT league_cap_audit_league_connection_id_fkey FOREIGN KEY (league_connection_id) REFERENCES public.league_connections(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.league_cap_settings
    ADD CONSTRAINT league_cap_settings_league_connection_id_league_connections_id_ FOREIGN KEY (league_connection_id) REFERENCES public.league_connections(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.league_connections
    ADD CONSTRAINT league_connections_league_group_id_league_groups_id_fk FOREIGN KEY (league_group_id) REFERENCES public.league_groups(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.league_connections
    ADD CONSTRAINT league_connections_user_id_users_id_fk FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.league_draft_profiles
    ADD CONSTRAINT league_draft_profiles_connection_id_fkey FOREIGN KEY (connection_id) REFERENCES public.league_connections(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.league_draft_results
    ADD CONSTRAINT league_draft_results_connection_id_fkey FOREIGN KEY (connection_id) REFERENCES public.league_connections(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.league_group_teams
    ADD CONSTRAINT league_group_teams_league_group_id_league_groups_id_fk FOREIGN KEY (league_group_id) REFERENCES public.league_groups(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.league_groups
    ADD CONSTRAINT league_groups_user_id_users_id_fk FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.league_invites
    ADD CONSTRAINT league_invites_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.league_invites
    ADD CONSTRAINT league_invites_league_connection_id_fkey FOREIGN KEY (league_connection_id) REFERENCES public.league_connections(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.league_keeper_projections
    ADD CONSTRAINT league_keeper_projections_league_connection_id_fkey FOREIGN KEY (league_connection_id) REFERENCES public.league_connections(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.league_keeper_projections
    ADD CONSTRAINT league_keeper_projections_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.league_members
    ADD CONSTRAINT league_members_invited_by_fkey FOREIGN KEY (invited_by) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.league_members
    ADD CONSTRAINT league_members_league_connection_id_fkey FOREIGN KEY (league_connection_id) REFERENCES public.league_connections(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.league_members
    ADD CONSTRAINT league_members_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.league_player_contracts
    ADD CONSTRAINT league_player_contracts_league_connection_id_league_connections FOREIGN KEY (league_connection_id) REFERENCES public.league_connections(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.league_player_contracts
    ADD CONSTRAINT league_player_contracts_player_id_players_id_fk FOREIGN KEY (player_id) REFERENCES public.players(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.league_rosters
    ADD CONSTRAINT league_rosters_league_connection_id_league_connections_id_fk FOREIGN KEY (league_connection_id) REFERENCES public.league_connections(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.league_standings
    ADD CONSTRAINT league_standings_league_connection_id_league_connections_id_fk FOREIGN KEY (league_connection_id) REFERENCES public.league_connections(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.league_trade_votes
    ADD CONSTRAINT league_trade_votes_trade_id_league_trades_id_fk FOREIGN KEY (trade_id) REFERENCES public.league_trades(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.league_trade_votes
    ADD CONSTRAINT league_trade_votes_user_id_users_id_fk FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.league_trades
    ADD CONSTRAINT league_trades_league_connection_id_league_connections_id_fk FOREIGN KEY (league_connection_id) REFERENCES public.league_connections(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.league_transactions
    ADD CONSTRAINT league_transactions_league_connection_id_league_connections_id_ FOREIGN KEY (league_connection_id) REFERENCES public.league_connections(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.managers
    ADD CONSTRAINT managers_league_group_id_league_groups_id_fk FOREIGN KEY (league_group_id) REFERENCES public.league_groups(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.managers
    ADD CONSTRAINT managers_user_id_users_id_fk FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.minor_league_stats
    ADD CONSTRAINT minor_league_stats_player_id_players_id_fk FOREIGN KEY (player_id) REFERENCES public.players(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.ownership_entries
    ADD CONSTRAINT ownership_entries_player_id_players_id_fk FOREIGN KEY (player_id) REFERENCES public.players(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.ownership_entries
    ADD CONSTRAINT ownership_entries_source_id_ranking_sources_id_fk FOREIGN KEY (source_id) REFERENCES public.ranking_sources(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.ownership_history
    ADD CONSTRAINT ownership_history_player_id_players_id_fk FOREIGN KEY (player_id) REFERENCES public.players(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.ownership_history
    ADD CONSTRAINT ownership_history_source_id_ranking_sources_id_fk FOREIGN KEY (source_id) REFERENCES public.ranking_sources(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.pitcher_season_stats
    ADD CONSTRAINT pitcher_season_stats_player_id_players_id_fk FOREIGN KEY (player_id) REFERENCES public.players(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.player_name_mappings
    ADD CONSTRAINT player_name_mappings_player_id_players_id_fk FOREIGN KEY (player_id) REFERENCES public.players(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.player_name_mappings
    ADD CONSTRAINT player_name_mappings_source_id_ranking_sources_id_fk FOREIGN KEY (source_id) REFERENCES public.ranking_sources(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.player_news
    ADD CONSTRAINT player_news_player_id_fkey FOREIGN KEY (player_id) REFERENCES public.players(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.player_notes
    ADD CONSTRAINT player_notes_player_id_fkey FOREIGN KEY (player_id) REFERENCES public.players(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.player_position_eligibility
    ADD CONSTRAINT player_position_eligibility_player_id_fkey FOREIGN KEY (player_id) REFERENCES public.players(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.player_position_games
    ADD CONSTRAINT player_position_games_player_id_fkey FOREIGN KEY (player_id) REFERENCES public.players(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.player_projections
    ADD CONSTRAINT player_projections_player_id_players_id_fk FOREIGN KEY (player_id) REFERENCES public.players(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.player_season_stats
    ADD CONSTRAINT player_season_stats_league_connection_id_league_connections_id_ FOREIGN KEY (league_connection_id) REFERENCES public.league_connections(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.position_overrides
    ADD CONSTRAINT position_overrides_player_id_fkey FOREIGN KEY (player_id) REFERENCES public.players(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.power_ranking_snapshots
    ADD CONSTRAINT power_ranking_snapshots_league_connection_id_league_connections FOREIGN KEY (league_connection_id) REFERENCES public.league_connections(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.power_rankings
    ADD CONSTRAINT power_rankings_voter_id_users_id_fk FOREIGN KEY (voter_id) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.provider_player_ids
    ADD CONSTRAINT provider_player_ids_player_id_fkey FOREIGN KEY (player_id) REFERENCES public.players(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.ranking_entries
    ADD CONSTRAINT ranking_entries_player_id_players_id_fk FOREIGN KEY (player_id) REFERENCES public.players(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.ranking_entries
    ADD CONSTRAINT ranking_entries_source_id_ranking_sources_id_fk FOREIGN KEY (source_id) REFERENCES public.ranking_sources(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.ranking_entry_blurb_history
    ADD CONSTRAINT ranking_entry_blurb_history_entry_id_ranking_entries_id_fk FOREIGN KEY (entry_id) REFERENCES public.ranking_entries(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.ranking_history
    ADD CONSTRAINT ranking_history_player_id_players_id_fk FOREIGN KEY (player_id) REFERENCES public.players(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.ranking_history
    ADD CONSTRAINT ranking_history_source_id_ranking_sources_id_fk FOREIGN KEY (source_id) REFERENCES public.ranking_sources(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.ranking_position_tiers
    ADD CONSTRAINT ranking_position_tiers_source_id_fkey FOREIGN KEY (source_id) REFERENCES public.ranking_sources(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.ranking_publish_snapshots
    ADD CONSTRAINT ranking_publish_snapshots_source_id_ranking_sources_id_fk FOREIGN KEY (source_id) REFERENCES public.ranking_sources(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.ranking_sources
    ADD CONSTRAINT ranking_sources_user_id_users_id_fk FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.roster_players
    ADD CONSTRAINT roster_players_league_roster_id_league_rosters_id_fk FOREIGN KEY (league_roster_id) REFERENCES public.league_rosters(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.roster_players
    ADD CONSTRAINT roster_players_player_id_players_id_fk FOREIGN KEY (player_id) REFERENCES public.players(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.roster_snapshots
    ADD CONSTRAINT roster_snapshots_league_connection_id_league_connections_id_fk FOREIGN KEY (league_connection_id) REFERENCES public.league_connections(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.rtsports_user_secrets
    ADD CONSTRAINT rtsports_user_secrets_user_id_users_id_fk FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.scrape_failures
    ADD CONSTRAINT scrape_failures_source_id_ranking_sources_id_fk FOREIGN KEY (source_id) REFERENCES public.ranking_sources(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.scrape_jobs
    ADD CONSTRAINT scrape_jobs_source_id_ranking_sources_id_fk FOREIGN KEY (source_id) REFERENCES public.ranking_sources(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.simulation_distributions
    ADD CONSTRAINT simulation_distributions_player_id_players_id_fk FOREIGN KEY (player_id) REFERENCES public.players(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.snapshot_players
    ADD CONSTRAINT snapshot_players_player_id_players_id_fk FOREIGN KEY (player_id) REFERENCES public.players(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.snapshot_players
    ADD CONSTRAINT snapshot_players_snapshot_id_roster_snapshots_id_fk FOREIGN KEY (snapshot_id) REFERENCES public.roster_snapshots(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.sync_jobs
    ADD CONSTRAINT sync_jobs_league_connection_id_league_connections_id_fk FOREIGN KEY (league_connection_id) REFERENCES public.league_connections(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.team_manager_history
    ADD CONSTRAINT team_manager_history_league_group_team_id_league_group_teams_id FOREIGN KEY (league_group_team_id) REFERENCES public.league_group_teams(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.team_manager_history
    ADD CONSTRAINT team_manager_history_manager_id_managers_id_fk FOREIGN KEY (manager_id) REFERENCES public.managers(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.team_season_links
    ADD CONSTRAINT team_season_links_league_connection_id_league_connections_id_fk FOREIGN KEY (league_connection_id) REFERENCES public.league_connections(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.team_season_links
    ADD CONSTRAINT team_season_links_league_group_team_id_league_group_teams_id_fk FOREIGN KEY (league_group_team_id) REFERENCES public.league_group_teams(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.trade_draft_picks
    ADD CONSTRAINT trade_draft_picks_trade_id_league_trades_id_fk FOREIGN KEY (trade_id) REFERENCES public.league_trades(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.trade_evaluations
    ADD CONSTRAINT trade_evaluations_user_id_users_id_fk FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.trade_frv_snapshots
    ADD CONSTRAINT trade_frv_snapshots_trade_id_community_trades_id_fk FOREIGN KEY (trade_id) REFERENCES public.community_trades(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.trade_players
    ADD CONSTRAINT trade_players_player_id_players_id_fk FOREIGN KEY (player_id) REFERENCES public.players(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.trade_players
    ADD CONSTRAINT trade_players_trade_id_league_trades_id_fk FOREIGN KEY (trade_id) REFERENCES public.league_trades(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.transaction_players
    ADD CONSTRAINT transaction_players_player_id_players_id_fk FOREIGN KEY (player_id) REFERENCES public.players(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.transaction_players
    ADD CONSTRAINT transaction_players_transaction_id_league_transactions_id_fk FOREIGN KEY (transaction_id) REFERENCES public.league_transactions(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.user_activity_daily
    ADD CONSTRAINT user_activity_daily_user_id_users_id_fk FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.user_prefs
    ADD CONSTRAINT user_prefs_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.user_rankings
    ADD CONSTRAINT user_rankings_user_id_users_id_fk FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.votes
    ADD CONSTRAINT votes_voter_id_users_id_fk FOREIGN KEY (voter_id) REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE ONLY public.weekly_matchups
    ADD CONSTRAINT weekly_matchups_league_connection_id_league_connections_id_fk FOREIGN KEY (league_connection_id) REFERENCES public.league_connections(id) ON DELETE CASCADE;

ALTER TABLE ONLY public.yahoo_oauth_tokens
    ADD CONSTRAINT yahoo_oauth_tokens_user_id_users_id_fk FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;

ALTER TABLE public.admin_audit_log ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.admin_job_runs ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.admin_mrr_daily ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.admin_subscription_events ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.app_channel_daily ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.app_first_sign_ins ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.email_category_optouts ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.grand_prize_activity_daily ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.grand_prize_awards ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.grand_prize_entries ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.grand_prize_flags ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.grand_prize_league_days ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.grand_prize_standings ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.hosted_app_devices ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.hosted_blind_bids ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.hosted_blind_lots ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.hosted_chat_reports ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.hosted_constitution_versions ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.hosted_contract_history ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.hosted_keeper_ledger ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.hosted_league_backups ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.hosted_live_activities ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.hosted_team_manager_invites ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.hosted_team_managers ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.hosted_user_blocks ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.league_activity_daily ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.league_metrics_daily ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.league_raptive_period ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.pool_snapshots ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.raptive_daily ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.raptive_dim_daily ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.raptive_page_daily ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.raptive_sync_runs ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.rum_vitals ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.settings_ask_log ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.sync_league_counters ENABLE ROW LEVEL SECURITY;

