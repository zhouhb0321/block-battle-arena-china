-- Phase 1a: Extend public.app_role enum in its own migration transaction.
-- PostgreSQL requires new enum values to be committed before DML/functions
-- in subsequent migrations can reference them.

ALTER TYPE public.app_role ADD VALUE IF NOT EXISTS 'ops_admin';
ALTER TYPE public.app_role ADD VALUE IF NOT EXISTS 'ad_manager';
ALTER TYPE public.app_role ADD VALUE IF NOT EXISTS 'finance_viewer';
