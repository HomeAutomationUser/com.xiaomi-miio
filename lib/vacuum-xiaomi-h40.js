'use strict';

// H40 (EU), xiaomi.vacuum.ov51gl. Property pairs confirmed on real H40 hardware.
const MODEL = 'xiaomi.vacuum.ov51gl';
const PERCENTAGES = [
    { siid: 12, piid: 1, did: 'main_brush_life_level', capability: 'measure_vacuum_main_brush_life', mainPoll: true },
    { siid: 13, piid: 1, did: 'side_brush_life_level', capability: 'measure_vacuum_side_brush_life', mainPoll: true },
    { siid: 14, piid: 1, did: 'filter_life_level', capability: 'measure_vacuum_filter_life', mainPoll: true },
    { siid: 19, piid: 1, did: 'dust_bag_life_level', capability: 'vacuum_xiaomi_dust_bag_left_level', alarm: 'alarm_vacuum_dust_bag', label: 'Dust bag' },
    { siid: 9, piid: 1, did: 'mop_life_level', capability: 'vacuum_xiaomi_mop_life_level', alarm: 'alarm_vacuum_mop', label: 'Mop' }
];
const HOURS = [
    { siid: 12, piid: 2, did: 'main_brush_left_time', capability: 'measure_vacuum_main_brush_hours' },
    { siid: 13, piid: 2, did: 'side_brush_left_time', capability: 'measure_vacuum_side_brush_hours' },
    { siid: 14, piid: 2, did: 'filter_left_time', capability: 'measure_vacuum_filter_hours' },
    { siid: 19, piid: 2, did: 'dust_bag_left_time', capability: 'measure_vacuum_dust_bag_hours' },
    { siid: 9, piid: 2, did: 'mop_left_time', capability: 'measure_vacuum_mop_hours' }
];
const READINGS = Object.freeze([...PERCENTAGES.map((entry) => Object.freeze({ ...entry, max: 100 })), ...HOURS.map((entry) => Object.freeze(entry))]);
const SHARED_CAPABILITIES = Object.freeze(['vacuum_xiaomi_mop_life_level', 'vacuum_xiaomi_dust_bag_left_level']);
const CAPABILITIES = Object.freeze(READINGS.flatMap(({ capability, alarm }) => alarm ? [capability, alarm] : [capability]));
const ONLY_H40_CAPABILITIES = Object.freeze(CAPABILITIES.filter((id) => !SHARED_CAPABILITIES.includes(id)));

function readValue(result, definition) {
    if (!Array.isArray(result)) return undefined;
    const entry = result.find((item) => item && item.siid === definition.siid && item.piid === definition.piid);
    const value = entry && entry.code === 0 ? entry.value : undefined;
    return Number.isSafeInteger(value) && value >= 0 && (definition.max === undefined || value <= definition.max) ? value : undefined;
}

module.exports = { MODEL, READINGS, SHARED_CAPABILITIES, CAPABILITIES, ONLY_H40_CAPABILITIES, readValue };
