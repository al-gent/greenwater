-- Deploy the explicit public projection and authenticated editor first.
-- RLS controls rows. Column grants also prevent filtering on private addresses.
-- Keep grants on existing service roles and all underlying data intact.
set local lock_timeout = '5s';
revoke select on public.vessels from public, anon, authenticated;
grant select (
  id, name, status, country, affiliation, operator_name, length, speed_cruise, scientists,
  main_activity, year_built, year_refit, call_sign, mmsi, imo_number, url_ship, primary_latitude,
  primary_longitude, beam, draft, crew, speed_max, ice_breaking, operating_area,
  operating_area_geojson, endurance, dpos, vessel_of_opportunity, daily_rate, daily_rate_currency,
  port_name, port_city, port_state, photo_urls, doc_details, last_updated, created_at, nodc_code,
  ism_cert, unols, euro, hull_material, officers, gross_tons, power_hp, range, capacity_dry,
  capacity_fuel, area_wetlab, area_drylab, water_gen, water_capacity, water_clean, freeboard_deck,
  free_deck_area, space_cont_lab, air_cond, operating_grids, engine_number, engine_make,
  engine_power, prop_diam, prop_maxrpm, aux_diesel_pwr, ac_voltage, ac_voltage_kva,
  ac_voltage_phases, ac_voltage_freq, ac_voltage_stabilized, ac_amps_stabilized, ac_freq_stabilized,
  dc_voltages, dc_voltage_max, nav_equipment, nav_communications, nav_gps, acoustic_echosound,
  acoustic_sonar, acoustic_silent, oc_winches, oc_steelwire_len, oc_steelwire_load,
  oc_condcable_len, oc_condcable_load, oc_trawl_len, oc_trawl_load, oc_other_len, oc_other_load,
  gantry_pos, gantry_abovedeck, gantry_outboard_ext, gantry_load, crane_pos, crane_abovedeck,
  crane_outboard_ext, crane_load, winch_other, dp_equip, dp_equip_printing, radioactive,
  core_capable, core_grab, core_box, core_gravity, core_piston, core_multi, ctd_cap, ctd_make,
  ctd_towed, ctd_oxy, ctd_trans, ctd_fluor, ctd_rosette, aquis_sms, aquis_multibeam, aquis_sidescan,
  aquis_adcp, underwater_vehicles, underwater_vehicles_rov, underwater_vehicles_auv,
  underwater_vehicles_sub, diving_cap, vessel_construct, vessel_class, vessel_other, amenities, organization_id
) on public.vessels to anon, authenticated;

do $$
begin
  if exists (
    select 1 from (values ('anon'), ('authenticated')) roles(role_name)
    where has_column_privilege(role_name, 'public.vessels', 'contact_email', 'select')
       or has_column_privilege(role_name, 'public.vessels', 'email', 'select')
       or not has_column_privilege(role_name, 'public.vessels', 'name', 'select')
  ) or not has_column_privilege('service_role', 'public.vessels', 'contact_email', 'select') then
    raise exception 'Unexpected vessel access after changing column grants';
  end if;
end $$;

notify pgrst, 'reload schema';
