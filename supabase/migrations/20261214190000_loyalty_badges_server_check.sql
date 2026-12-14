-- Loyalty badges unlock the FETTLELOYALTY discount codes in
-- create-payment-intent, but any signed-in client could add badge rows for
-- themselves (docs/backend-todo.md, "Open security issue"). From now on a
-- badge can only be added when the client's own bundle use backs it: sessions
-- used across all their bundles (user_packages), the same count the
-- dashboard's Loyalty Rewards card shows (usePackageStats). Clients can't
-- change user_packages, so they can't fake that count.
--
-- Nothing changes for clients: the dashboard still adds a badge when the
-- count reaches it, and badges already earned are left as they are.
--
-- Thresholds mirror ACHIEVEMENTS in src/hooks/useAchievements.ts (a test
-- keeps the two in step). Badges not listed here (streaks) can't be added.

create or replace function public.my_loyalty_milestone_reached(_achievement_id text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select (
    coalesce(
      (select sum(p.total_sessions - p.remaining_sessions)
         from public.user_packages p
        where p.user_id = auth.uid()),
      0
    ) >= case _achievement_id
           when 'first_session' then 1
           when 'three_sessions' then 3
           when 'five_sessions' then 5
           when 'ten_sessions' then 10
           when 'twenty_sessions' then 20
         end
  ) is true;
$$;

comment on function public.my_loyalty_milestone_reached(text) is
  'True when the signed-in client''s bundle use reaches this loyalty badge. Used by the user_achievements insert policy.';

-- Only signed-in clients, and only about themselves (it reads auth.uid()).
revoke all on function public.my_loyalty_milestone_reached(text) from public, anon;
grant execute on function public.my_loyalty_milestone_reached(text) to authenticated;

drop policy if exists "Users can insert their own achievements" on public.user_achievements;

create policy "Users can add badges their bundle use backs"
  on public.user_achievements
  for insert
  to authenticated
  with check (auth.uid() = user_id and public.my_loyalty_milestone_reached(achievement_id));
