const path = require('node:path');
const { home, contained, prepare, load } = require('../handover/config');

it.each(['auction_imaniprima_dev', 'auction_imaniprima_uat', 'mentor_demo_12345678', '../rehearsal'])(
  'refuses %s before contacting Docker or preparing secrets',
  (project) => {
    expect(() => prepare({ project })).toThrow('Invalid rehearsal identity');
    expect(() => load(project)).toThrow('Unknown rehearsal project');
  }
);
it('refuses arbitrary ports and filesystem paths outside the private rehearsal directory', () => {
  expect(() => prepare({ port: 4300 })).toThrow('Invalid rehearsal identity');
  expect(() => contained(path.join(home, '..', 'mentor'))).toThrow('must stay within');
  expect(() => contained(home)).toThrow('must stay within');
  expect(contained(path.join(home, 'owned', 'manifest.json'))).toBe(
    path.join(home, 'owned', 'manifest.json')
  );
});
