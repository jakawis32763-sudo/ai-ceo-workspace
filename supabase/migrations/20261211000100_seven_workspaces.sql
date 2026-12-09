-- Seven workspaces for new installs: one per business, matching the live data.
-- Only replaces the first-sign-in function. An organization that already exists is
-- returned unchanged, so running this on a live database moves and creates nothing.

create or replace function public.bootstrap_owner(p_org_name text default 'AI CEO Workspace')
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_org uuid;
  ws_a uuid; ws_b uuid; ws_c uuid; ws_d uuid; ws_e uuid; ws_f uuid;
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
    values (v_org, 'freelance', 'A', 'Personal & Freelance', 'งานฟรีแลนซ์ส่วนตัว', 1) returning id into ws_a;
  insert into workspaces (org_id, kind, code, name, name_th, sort_order)
    values (v_org, 'freelance', 'B', 'Fairy Nails & Spa', 'ร้านทำเล็บและสปา Fairy', 2) returning id into ws_b;
  insert into workspaces (org_id, kind, code, name, name_th, sort_order)
    values (v_org, 'freelance', 'C', 'Kwanjai Farm', 'ขวัญใจฟาร์ม', 3) returning id into ws_c;
  -- Company name supplied by the owner. Tax ID / address / VAT status left
  -- empty on purpose: the owner fills them in Settings.
  insert into workspaces (org_id, kind, code, name, name_th, legal_name, sort_order)
    values (v_org, 'company', 'D', 'Soon Boonprasertsilp Co., Ltd.', 'บริษัท ส.บุญประเสริฐศิลป์ จำกัด',
            'บริษัท ส.บุญประเสริฐศิลป์ จำกัด', 4) returning id into ws_d;
  insert into workspaces (org_id, kind, code, name, name_th, sort_order)
    values (v_org, 'freelance', 'E', 'Baan Suksamran', 'บ้านสุขสำราญ', 5) returning id into ws_e;
  insert into workspaces (org_id, kind, code, name, name_th, sort_order)
    values (v_org, 'village_admin', 'F', 'Community & Village Administration (Bang Chan)', 'งานชุมชนและหมู่บ้าน บางจาน', 6)
    returning id into ws_f;
  insert into workspaces (org_id, kind, code, name, name_th, sort_order, settings)
    values (v_org, 'studio_3d', 'G', '3D Studio', 'สตูดิโอ 3D โมเดล & พิมพ์ 3D', 7,
            jsonb_build_object('stage', 'business_development',
                               'equipment', jsonb_build_array('Bambu Lab A1 Combo'),
                               'software', jsonb_build_array('ZBrush')));

  -- Initial brands (owner list). Fairy Cafe intentionally excluded.
  insert into brands (workspace_id, name, name_th, status, notes) values
    (ws_c, 'Kwanjai Farm',                  'ขวัญใจฟาร์ม',          'active', null),
    (ws_b, 'Fairy Nails & Spa',             'Fairy Nail and Spa',   'active', null),
    (ws_e, 'Baan Suksamran Phetchaburi',    'บ้านสุขสำราญ เพชรบุรี', 'active', null),
    (ws_a, 'Personal Brand',                'แบรนด์ส่วนตัว',        'active', null),
    (ws_a, 'The Trust Home',                'เดอะ ทรัสต์โฮม',        'active', null),
    (ws_f, 'Village Headman Moo 1, Bang Chan', 'ผู้ใหญ่บ้าน หมู่ 1 บางจาน', 'active', null),
    (ws_d, 'Traditional Stucco Craft of Mueang Phetchaburi', 'งานปูนปั้นเมืองเพชร', 'active', null),
    (ws_d, 'Chang Pun Pan Phetchaburi',      'ช่างปูนปั้นเมืองเพชร',  'active', null),
    (ws_d, 'Soon Boonprasertsilp Co., Ltd.', 'บริษัท ส.บุญประเสริฐศิลป์ จำกัด', 'active', null);

  -- Owner-stated provisional income: 10,000 THB / month (editable).
  insert into recurring_items (workspace_id, entry_type, description, amount, is_provisional, notes)
    values (ws_f, 'income', 'Village headman monthly compensation (ค่าตอบแทนผู้ใหญ่บ้าน)', 10000, true,
            'Provisional figure stated by the owner. Record actual amounts and payment dates in the ledger.');

  insert into activity_log (org_id, actor_kind, actor_id, action, entity, entity_id, summary)
    values (v_org, 'system', v_uid, 'bootstrap', 'organizations', v_org, 'Organization and workspaces created');

  return v_org;
end $$;

