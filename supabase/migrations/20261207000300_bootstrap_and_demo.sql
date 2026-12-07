-- =====================================================================
-- Owner bootstrap: creates the organization, the four financial
-- workspaces and the owner-specified initial brands on first sign-in.
-- Contains NO invented financial, tax, address or bank data.
-- =====================================================================

create or replace function public.bootstrap_owner(p_org_name text default 'AI CEO Workspace')
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_org uuid;
  ws_a uuid; ws_b uuid; ws_c uuid; ws_d uuid;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  select id into v_org from organizations where owner_id = v_uid order by created_at limit 1;
  if v_org is not null then
    return v_org;
  end if;

  insert into organizations (name, owner_id) values (coalesce(nullif(trim(p_org_name), ''), 'AI CEO Workspace'), v_uid)
  returning id into v_org;
  insert into org_members (org_id, user_id, role) values (v_org, v_uid, 'owner');

  insert into workspaces (org_id, kind, code, name, name_th, sort_order)
    values (v_org, 'freelance', 'A', 'Personal Freelance', 'งานฟรีแลนซ์ส่วนตัว', 1) returning id into ws_a;
  insert into workspaces (org_id, kind, code, name, name_th, sort_order, settings)
    values (v_org, 'studio_3d', 'B', '3D Studio', 'สตูดิโอ 3D โมเดล & พิมพ์ 3D', 2,
            jsonb_build_object('stage', 'business_development',
                               'equipment', jsonb_build_array('Bambu Lab A1 Combo'),
                               'software', jsonb_build_array('ZBrush'))) returning id into ws_b;
  insert into workspaces (org_id, kind, code, name, name_th, sort_order)
    values (v_org, 'village_admin', 'C', 'Village Administration', 'งานผู้ใหญ่บ้าน', 3) returning id into ws_c;
  -- Company name supplied by the owner. Tax ID / address / VAT status left
  -- empty on purpose: the owner fills them in Settings.
  insert into workspaces (org_id, kind, code, name, name_th, legal_name, sort_order)
    values (v_org, 'company', 'D', 'Soon Boonprasertsilp Co., Ltd.', 'บริษัท ส.บุญประเสริฐศิลป์ จำกัด',
            'บริษัท ส.บุญประเสริฐศิลป์ จำกัด', 4) returning id into ws_d;

  -- Initial brands (owner list). Fairy Cafe intentionally excluded.
  insert into brands (workspace_id, name, name_th, status, notes) values
    (ws_a, 'Kwanjai Farm',                  'ขวัญใจฟาร์ม',          'active', null),
    (ws_a, 'Fairy Nails & Spa',             'Fairy Nail and Spa',   'active', null),
    (ws_a, 'Baan Suksamran Phetchaburi',    'บ้านสุขสำราญ เพชรบุรี', 'active', null),
    (ws_a, 'Personal Brand',                'แบรนด์ส่วนตัว',        'active', null),
    (ws_a, 'The Trust Home',                'เดอะ ทรัสต์โฮม',        'pending_confirmation',
           'Inactive until the owner confirms inclusion.'),
    (ws_c, 'Village Headman Moo 1, Bang Chan', 'ผู้ใหญ่บ้าน หมู่ 1 บางจาน', 'active', null),
    (ws_d, 'Traditional Stucco Craft of Mueang Phetchaburi', 'งานปูนปั้นเมืองเพชร', 'active',
           'ASSUMPTION: placed in the company workspace. Move if this is a freelance client.'),
    (ws_d, 'Chang Pun Pan Phetchaburi',      'ช่างปูนปั้นเมืองเพชร',  'active',
           'ASSUMPTION: placed in the company workspace. Move if this is a freelance client.'),
    (ws_d, 'Soon Boonprasertsilp Co., Ltd.', 'บริษัท ส.บุญประเสริฐศิลป์ จำกัด', 'active', null);

  -- Owner-stated provisional income: 10,000 THB / month (editable).
  insert into recurring_items (workspace_id, entry_type, description, amount, is_provisional, notes)
    values (ws_c, 'income', 'Village headman monthly compensation (ค่าตอบแทนผู้ใหญ่บ้าน)', 10000, true,
            'Provisional figure stated by the owner. Record actual amounts and payment dates in the ledger.');

  insert into activity_log (org_id, actor_kind, actor_id, action, entity, entity_id, summary)
    values (v_org, 'system', v_uid, 'bootstrap', 'organizations', v_org, 'Organization and workspaces created');

  return v_org;
end $$;

revoke all on function public.bootstrap_owner(text) from public;
grant execute on function public.bootstrap_owner(text) to authenticated;

-- ---------------------------------------------------------------------
-- Demo mode: clearly labelled sample data. Every row is is_demo = true
-- and prefixed "[DEMO]". Never used in production reports when off.
-- ---------------------------------------------------------------------
create or replace function public.load_demo_data(p_org uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  ws_a uuid; ws_d uuid; c1 uuid; c2 uuid; p1 uuid; p2 uuid; b1 uuid;
begin
  if public.org_role(p_org) <> 'owner' or public.org_role(p_org) is null then
    raise exception 'only the owner can load demo data' using errcode = '42501';
  end if;
  if exists (select 1 from organizations where id = p_org and demo_mode) then
    return;
  end if;

  select id into ws_a from workspaces where org_id = p_org and code = 'A';
  select id into ws_d from workspaces where org_id = p_org and code = 'D';

  insert into clients (workspace_id, name, status, is_demo, notes)
    values (ws_a, '[DEMO] Sample Retainer Client', 'active', true, 'Sample data — demo mode only') returning id into c1;
  insert into clients (workspace_id, name, status, is_demo, notes)
    values (ws_d, '[DEMO] Sample Temple Restoration Client', 'active', true, 'Sample data — demo mode only') returning id into c2;
  insert into brands (workspace_id, client_id, name, status, is_demo, colors)
    values (ws_a, c1, '[DEMO] Sample Brand', 'active', true, '["#B9A6E8","#2A2A33"]') returning id into b1;

  insert into projects (workspace_id, client_id, brand_id, name, status, priority, start_date, due_date, is_recurring, is_demo)
    values (ws_a, c1, b1, '[DEMO] Monthly content retainer', 'in_progress', 'high',
            date_trunc('month', current_date)::date, (date_trunc('month', current_date) + interval '1 month - 1 day')::date, true, true)
    returning id into p1;
  insert into projects (workspace_id, client_id, name, status, priority, start_date, due_date, budget, is_demo)
    values (ws_d, c2, '[DEMO] Stucco facade restoration', 'planning', 'medium', current_date, current_date + 45, 150000, true)
    returning id into p2;

  insert into tasks (workspace_id, project_id, brand_id, title, status, priority, due_date, est_minutes, progress, is_demo) values
    (ws_a, p1, b1, '[DEMO] Edit 30-second promo clip', 'in_progress', 'high',   current_date,     120, 40, true),
    (ws_a, p1, b1, '[DEMO] Write captions for 7 posts', 'new',         'medium', current_date + 2,  60,  0, true),
    (ws_a, p1, b1, '[DEMO] Send weekly report',         'new',         'low',    current_date - 1,  30,  0, true),
    (ws_d, p2, null, '[DEMO] Site survey & measurements', 'planning',  'medium', current_date + 5, 240,  0, true);

  insert into ledger_entries (workspace_id, entry_type, status, category, description, client_id, project_id,
                              gross_amount, wht_amount, document_date, due_date, settled_date, is_demo) values
    (ws_a, 'income',  'settled',  'retainer', '[DEMO] Retainer — this month', c1, p1, 15000, 450, current_date, current_date, current_date, true),
    (ws_a, 'income',  'expected', 'project',  '[DEMO] Extra video edit',      c1, p1,  5000, 150, current_date, current_date + 10, null, true),
    (ws_a, 'expense', 'settled',  'software', '[DEMO] Editing software subscription', null, null, 790, 0, current_date, null, current_date, true),
    (ws_d, 'income',  'expected', 'project',  '[DEMO] Facade restoration — deposit', c2, p2, 45000, 1350, current_date, current_date + 7, null, true),
    (ws_d, 'expense', 'settled',  'materials','[DEMO] Lime & sand purchase',  null, p2, 8200, 0, current_date, null, current_date, true);

  update organizations set demo_mode = true where id = p_org;
end $$;

create or replace function public.clear_demo_data(p_org uuid)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if public.org_role(p_org) is distinct from 'owner' then
    raise exception 'only the owner can clear demo data' using errcode = '42501';
  end if;
  delete from ledger_entries  where is_demo and workspace_id in (select id from workspaces where org_id = p_org);
  delete from recurring_items where is_demo and workspace_id in (select id from workspaces where org_id = p_org);
  delete from tasks           where is_demo and workspace_id in (select id from workspaces where org_id = p_org);
  delete from projects        where is_demo and workspace_id in (select id from workspaces where org_id = p_org);
  delete from brands          where is_demo and workspace_id in (select id from workspaces where org_id = p_org);
  delete from clients         where is_demo and workspace_id in (select id from workspaces where org_id = p_org);
  update organizations set demo_mode = false where id = p_org;
end $$;

revoke all on function public.load_demo_data(uuid)  from public;
revoke all on function public.clear_demo_data(uuid) from public;
grant execute on function public.load_demo_data(uuid)  to authenticated;
grant execute on function public.clear_demo_data(uuid) to authenticated;
