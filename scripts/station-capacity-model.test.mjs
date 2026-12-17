import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeKioskData } from '../src/utils/helpers.js';

const moduleWithSlots = (id, capacity) => ({
    id,
    slots: Array.from({ length: capacity }, (_, index) => ({ position: index + 1 })),
});
const base = moduleWithSlots('base', 12);
const expansion = { ...moduleWithSlots('expansion', 12), online: false };
const normalize = kiosk => normalizeKioskData([kiosk])[0];

test('FR8012 takes its model number from both bound 12-slot modules', () => {
    const hardware = Object.freeze({ type: 'CT12', modules: 3 });
    const station = { stationid: 'FR8012', hardware, moduleIds: ['base'], modules: [base] };
    assert.equal(normalize(station).stationModel, 'CT12');

    const expanded = normalize({ ...station, moduleIds: ['base', 'expansion'], modules: [base, expansion], slotscount: 24 });
    assert.equal(expanded.stationModel, 'CT24');
    assert.equal(expanded.hardware, hardware);
    assert.equal(expanded.hardware.screen, undefined);

    // An unbound module's last report and old aggregate count cannot keep the larger designation.
    const detached = normalize({ ...station, modules: [base, expansion], slotscount: 24 });
    assert.equal(detached.stationModel, 'CT12');
});

test('the designation preserves the screen-equipped CTS family and leaves single cabinets alone', () => {
    const hardware = { type: 'CT12', model: 'CTS12', vendorModel: 'ZD-U06' };
    const station = { stationid: 'US6000', hardware, moduleIds: ['base'], modules: [base] };
    assert.equal(normalize(station).stationModel, 'CTS12');
    assert.equal(normalize({ ...station, moduleIds: ['base', 'expansion'], modules: [base, expansion] }).stationModel, 'CTS24');

    for (const capacity of [24, 40]) {
        const type = `CK${capacity}`;
        const kiosk = normalize({ hardware: { type }, moduleIds: ['cabinet'], modules: [moduleWithSlots('cabinet', capacity)] });
        assert.equal(kiosk.stationModel, type);
    }
});

test('a bound module adds its configured capacity independently of its inventory', () => {
    const modules = [base, { id: 'small', capacity: 4, slots: [], online: false }];
    const station = { hardware: { type: 'CT12' }, moduleIds: ['base', 'small', 'small'], modules };
    assert.equal(normalize(station).stationModel, 'CT16');
    assert.equal(normalize({ ...station, modules: [base] }).stationModel, 'CT12');
    assert.equal(normalize({ ...station, modules: [base, { id: 'small', slots: [] }] }).stationModel, 'CT12');
});

test('legacy partial inventories keep their cabinet model', () => {
    const kiosk = normalize({ hardware: { type: 'CK50' }, slotscount: 38 });
    assert.equal(kiosk.stationModel, 'CK50');
});
