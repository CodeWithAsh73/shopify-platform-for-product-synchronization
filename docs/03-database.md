# Relational database contract
Implementation must generate a valid Prisma schema and reviewed SQL migrations after inspecting the actual dev database. This document is a logical design, not a migration to execute blindly. All IDs internal UUIDs; timestamps timestamptz UTC; Shopify GIDs strings; currency ISO 4217; money numeric precision chosen explicitly (e.g. numeric(20,6)), Decimal in TypeScript, validate currency minor-unit rounding. Avoid float. Version counters bigint or int with safe serialization. Never store plaintext credentials.
## Tables and key columns
| Table | Core fields and constraints |
|---|---|
| organizations | id, name, slug unique, base_currency, created_at |
| users | id references Supabase Auth subject via supported approach, display_name; never password |
| organization_members | org_id,user_id,role,status; unique(org,user) |
| member_store_access | org_id,member_id,store_id; optional restrictions |
| invitations | org_id,normalized_email,role,token_hash,expires_at,accepted_at |
| stores | id,org_id,canonical_shop_domain unique (default exclusive ownership), shop_gid, name,currency,locale,timezone,state,enabled,connected_at |
| store_credentials | org_id,store_id unique,auth_mode,ciphertext,nonce,tag,key_version,expiry,refresh_expiry,scopes,credential_revision; server-only |
| store_settings | org_id,store_id unique,external_change_policy,auto_import,publish_policy,default_locale,config_revision |
| products | id,org_id,title,description_html,vendor,handle,category,base_currency,status,revision,archived_at; scoped handle index |
| product_options | org_id,product_id,name,position; unique product+position/name |
| product_option_values | org_id,option_id,value,position |
| product_variants | id,org_id,product_id,sku,barcode,base_price,compare_at,weight_value,weight_unit,track_inventory,variant_key; unique(product,variant_key) |
| variant_option_values | org_id,variant_id,option_id,value_id; unique variant+option |
| product_media | id,org_id,product_id,object_key,media_type,alt,position,checksum |
| product_versions | org_id,product_id,revision,snapshot_json,actor_id,created_at; unique product+revision |
| collections | id,org_id,title,handle,description |
| collection_products | org_id,collection_id,product_id unique pair |
| collection_mappings | org_id,collection_id,store_id,shopify_collection_gid unique scoped pairs |
| product_listings | id,org_id,product_id,store_id,enabled,desired_revision,applied_revision,shopify_product_gid nullable,external_key,desired_snapshot_hash,applied_hash,sync_state,publication_state,last_error,last_synced_at; unique(org,product,store), unique(store,external_key), partial unique(store,shopify_product_gid) |
| listing_field_overrides | org_id,listing_id,field_key,mode,value_json,generated_revision,approval_state; unique listing+field |
| variant_listings | org_id,listing_id,variant_id,shopify_variant_gid,enabled,price_override,currency,calculated_price,price_rule_version; unique listing+variant; unique scoped Shopify variant GID |
| pricing_rules | id,org_id,store_id,scope,target,priority,type,params_json,version,enabled |
| fx_rate_snapshots | org_id,base,quote,rate,source,observed_at; positive rate |
| localization_rules | org_id,store_id,locale,prompt_template,version,approval_required |
| ai_generations | org_id,listing_id,field,input_hash,model,prompt_version,candidate,approval_state,created_at |
| webhook_events | org_id/store_id when resolved,app_identity,delivery_id,topic,verified_at,received_at,status,redacted payload or retention-limited payload; unique(app_identity,delivery_id) |
| outbox_events | id,org_id,aggregate_type,idempotency_key,aggregate_id,revision,type,payload,state,available_at,lease_until,attempts,dispatched_at; unique idempotency key |
| sync_jobs | id,org_id,store_id,listing_id,desired_revision,operation,job_key,state,last_error,attempts,timestamps; unique job_key |
| sync_attempts | org_id,job_id,attempt_no,started_at,finished_at,result_code,redacted_error,correlation_id |
| audit_logs | id,org_id,actor_type,actor_id,entity_type,entity_id,action,revision,redacted_diff,created_at |
## Constraints and tenant isolation
Use composite unique(org_id,id) and tenant-aware composite FKs where owned records reference others, not org_id alone. Check nonnegative prices/weight, valid compare-at policy, applied_revision <= desired_revision, positive FX, unique active variant combinations. SKUs need not be globally unique. Index store/listing state, catalog updated_at, outbox state/available_at, sync job store/state, membership, webhook delivery and audit org/time. Use cursor pagination stable with id tie-breaker.
## Access and migration policy
Deny browser access to backend-only tables through grants/RLS. RLS alone does not protect privileged Prisma/service connections: use scoped runtime queries, composite FKs, restricted role, explicit tenancy tests; if transaction-scoped RLS context is selected, set it safely within each transaction and test pooled connection isolation. No service role in frontend. Keep credentials tables inaccessible to anonymous/authenticated browser roles. Use forward-only reviewed migrations, backups and migration history parity; do not dual-apply SQL via MCP and Prisma. Seed demo only on explicit development environment.
