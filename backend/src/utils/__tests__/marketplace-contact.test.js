const { canViewPrivateData } = require('../authorization');
const { serializeMarketplaceContact } = require('../marketplace-contact');
const contact = {
  id: 'owner',
  name: 'Public name',
  email: 'private@example.test',
  status: 'ACTIVE',
  verificationStatus: 'VERIFIED',
  passwordHash: 'must-not-leak',
  phone: 'must-not-leak'
};

it.each([undefined, null, {}, { userId: 'other', roles: ['BUYER'] }, { roles: 'NOT_ADMIN' }])(
  'denies private fields by default for %j',
  (auth) => {
    expect(canViewPrivateData(auth, contact.id)).toBe(false);
    expect(serializeMarketplaceContact(contact, auth)).toEqual({
      id: 'owner',
      name: 'Public name',
      email: null,
      verificationStatus: 'VERIFIED'
    });
  }
);
it.each([
  { userId: 'owner', roles: ['VENDOR'] },
  { userId: 'admin', roles: ['ADMIN'] }
])('retains contact email only for self/admin %j', (auth) => {
  expect(serializeMarketplaceContact(contact, auth, { includeStatus: true })).toEqual({
    id: 'owner',
    name: 'Public name',
    email: contact.email,
    verificationStatus: 'VERIFIED',
    status: 'ACTIVE'
  });
});
it('does not infer ownership from two missing IDs or mutate the source', () => {
  expect(canViewPrivateData({}, undefined)).toBe(false);
  expect(serializeMarketplaceContact(null)).toBeNull();
  serializeMarketplaceContact(contact);
  expect(contact.email).toBe('private@example.test');
});
