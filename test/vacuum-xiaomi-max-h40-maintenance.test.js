'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const fs = require('node:fs');
const path = require('node:path');
const H40 = require('../lib/vacuum-xiaomi-h40.js');
const originalModuleLoad = Module._load;
Module._load = function loadWithHomeyStub(request, parent, isMain) {
    if (request === 'homey') return { Device: class Device {}, Driver: class Driver {} };
    return originalModuleLoad.call(this, request, parent, isMain);
};
const VacuumDevice = require('../drivers/vacuum_xiaomi_vacuum_max/device.js');
const VacuumDriver = require('../drivers/vacuum_xiaomi_vacuum_max/driver.js');
Module._load = originalModuleLoad;

const sample = [
    [12, 1, 28], [13, 1, 0], [14, 1, 78], [19, 1, 0], [9, 1, 100],
    [12, 2, 81], [13, 2, 0], [14, 2, 115], [19, 2, 0], [9, 2, 80]
].map(([siid, piid, value]) => ({ siid, piid, code: 0, value }));

function createDevice(model = H40.MODEL, initialCapabilities = H40.CAPABILITIES) {
    const device = Object.create(VacuumDevice.prototype);
    const capabilities = new Map(initialCapabilities.map((cap) => [cap, null]));
    const calls = [], writes = [], added = [], triggers = [], errors = [];
    device._resetX20StatusTracking = () => {};
    device._applyModelProperties(model);
    device.miio = {};
    device.hasCapability = (cap) => capabilities.has(cap);
    device.getCapabilityValue = (cap) => capabilities.get(cap);
    device.setCapabilityValue = async (cap, value) => { writes.push([cap, value]); capabilities.set(cap, value); };
    device.addCapability = async (cap) => { added.push(cap); capabilities.set(cap, null); };
    device.getSetting = () => 20;
    device.log = () => {};
    device.error = (msg) => errors.push(msg);
    device.homey = { flow: { getDeviceTriggerCard: (id) => ({ trigger: async (_, tokens) => triggers.push({ id, ...tokens }) }) } };
    device.callVacuumGetProperties = async (properties) => {
        calls.push(properties);
        return sample.filter((entry) => properties.some((prop) => prop.siid === entry.siid && prop.piid === entry.piid));
    };
    return { device, capabilities, calls, writes, added, triggers, errors };
}

test('H40 publishes all ten verified maintenance readings and alarms without re-reading main poll values', async () => {
    const { device, capabilities, calls, writes, triggers } = createDevice();
    await device._updateConsumableLifeCapabilities(sample.slice(0, 3));
    assert.deepEqual(H40.READINGS.map((entry) => capabilities.get(entry.capability)), [28, 0, 78, 0, 100, 81, 0, 115, 0, 80]);
    assert.equal(capabilities.get('alarm_vacuum_dust_bag'), true);
    assert.equal(capabilities.get('alarm_vacuum_mop'), false);
    assert.deepEqual(triggers, [{ id: 'alertVacuum', consumable: 'Dust bag', value: '0%' }]);
    assert.equal(calls.length, 7);
    assert.ok(calls.every((props) => props.length === 1));
    assert.deepEqual(calls.map(([p]) => [p.siid, p.piid]), [[19,1],[9,1],[12,2],[13,2],[14,2],[19,2],[9,2]]);
    const count = writes.length;
    await device._updateConsumableLifeCapabilities(sample.slice(0, 3));
    assert.equal(writes.length, count);
    assert.equal(triggers.length, 1);
});

test('invalid, missing and out-of-range readings keep previous values; valid replacement clears dust bag alarm', async () => {
    const { device, capabilities, triggers } = createDevice();
    await device._updateConsumableLifeCapabilities(sample.slice(0, 3));
    device.callVacuumGetProperties = async ([p]) => {
        if (p.siid === 19 && p.piid === 1) return [{ ...p, code: -1, value: 100 }];
        if (p.siid === 9 && p.piid === 1) return [{ ...p, code: 0, value: 101 }];
        return [{ ...p, code: 0, value: -1 }];
    };
    await device._updateConsumableLifeCapabilities([{ siid: 12, piid: 1, code: 0, value: null }]);
    assert.equal(capabilities.get('measure_vacuum_main_brush_life'), 28);
    assert.equal(capabilities.get('vacuum_xiaomi_mop_life_level'), 100);
    assert.equal(capabilities.get('measure_vacuum_main_brush_hours'), 81);
    assert.equal(capabilities.get('alarm_vacuum_dust_bag'), true);
    device.callVacuumGetProperties = async ([p]) => [{ ...p, code: 0, value: p.siid === 19 ? 100 : 10 }];
    await device._updateConsumableLifeCapabilities([]);
    assert.equal(capabilities.get('alarm_vacuum_dust_bag'), false);
    assert.equal(capabilities.get('alarm_vacuum_mop'), true);
    assert.equal(triggers.at(-1).consumable, 'Mop');
});

test('transport error keeps old readings, stops optional reads for that poll and permits recovery', async () => {
    const { device, capabilities, errors } = createDevice();
    await device._updateConsumableLifeCapabilities(sample);
    const recover = device.callVacuumGetProperties;
    let attempts = 0;
    device.callVacuumGetProperties = async () => { attempts++; throw new Error('test timeout'); };
    await device._updateConsumableLifeCapabilities([{ siid: 12, piid: 1, code: 0, value: 27 }]);
    assert.equal(attempts, 1);
    assert.equal(capabilities.get('measure_vacuum_main_brush_life'), 27);
    assert.equal(capabilities.get('alarm_vacuum_dust_bag'), true);
    assert.equal(errors.length, 1);
    device.callVacuumGetProperties = recover;
    await device._updateConsumableLifeCapabilities(sample);
    assert.equal(device._h40MaintenanceReadFailureLogged, false);
});

test('connection replacement discards optional readings from the old connection', async () => {
    const { device, capabilities } = createDevice();
    device.callVacuumGetProperties = async ([p]) => { device.miio = {}; return [{ ...p, code: 0, value: 0 }]; };
    await device._updateConsumableLifeCapabilities([]);
    assert.equal(capabilities.get('vacuum_xiaomi_dust_bag_left_level'), null);
    assert.equal(capabilities.get('alarm_vacuum_dust_bag'), null);
});

test('migration is idempotent and only H40 receives the extra capabilities', async () => {
    const h40 = createDevice(H40.MODEL, ['vacuum_xiaomi_dust_bag_left_level']);
    await h40.device._migrateConsumableLifeCapabilities();
    await h40.device._migrateConsumableLifeCapabilities();
    assert.equal(h40.added.length, H40.CAPABILITIES.length - 1);
    assert.ok(H40.CAPABILITIES.every((cap) => h40.capabilities.has(cap)));
    const other = createDevice('xiaomi.vacuum.ov71gl', []);
    await other.device._migrateConsumableLifeCapabilities();
    await other.device._updateConsumableLifeCapabilities(sample);
    assert.equal(other.added.length, 0);
    assert.equal(other.calls.length, 0);
    const ov21 = createDevice('xiaomi.vacuum.ov21gl', []);
    await ov21.device._migrateConsumableLifeCapabilities();
    assert.deepEqual(ov21.added, H40.SHARED_CAPABILITIES);
});

test('pairing and Compose expose the H40 capabilities only on supported models', () => {
    const driver = Object.create(VacuumDriver.prototype);
    driver.manifest = require('../drivers/vacuum_xiaomi_vacuum_max/driver.compose.json');
    assert.ok(H40.CAPABILITIES.every((cap) => driver.getPairingCapabilities(H40.MODEL).includes(cap)));
    for (const model of ['xiaomi.vacuum.d101','xiaomi.vacuum.d101gl','xiaomi.vacuum.ov71gl','xiaomi.vacuum.ov21gl','xiaomi.vacuum.ov43gb','xiaomi.vacuum.d110ch']) {
        assert.ok(H40.ONLY_H40_CAPABILITIES.every((cap) => !driver.getPairingCapabilities(model).includes(cap)));
    }
    for (const cap of H40.CAPABILITIES) {
        const definition = JSON.parse(fs.readFileSync(path.join(__dirname, '../.homeycompose/capabilities', cap + '.json'), 'utf8'));
        assert.equal(definition.getable, true);
        assert.equal(definition.setable, false);
        assert.equal(definition.type, cap.startsWith('alarm_') ? 'boolean' : 'number');
    }
});
