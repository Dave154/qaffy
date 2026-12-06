alter table public.app_settings
  add column if not exists delivery_fee_amount numeric(10, 2) not null default 0;

alter table public.orders
  add column if not exists delivery_fee_amount numeric(10, 2);

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'app_settings_delivery_fee_nonnegative'
  ) then
    alter table public.app_settings
      add constraint app_settings_delivery_fee_nonnegative
      check (delivery_fee_amount >= 0);
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'orders_delivery_fee_nonnegative'
  ) then
    alter table public.orders
      add constraint orders_delivery_fee_nonnegative
      check (delivery_fee_amount >= 0);
  end if;
end;
$$;

insert into public.app_settings (key, delivery_fee_amount)
values ('delivery_fee', 0)
on conflict (key) do nothing;
