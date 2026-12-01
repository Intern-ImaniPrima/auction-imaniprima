jest.mock('../../availabilities/availability-release.service', () => ({ releaseAvailability: jest.fn() }));
jest.mock('../../notifications/notification.service', () => ({ createManyForUsers: jest.fn() }));
jest.mock('../../order-timeline/order-timeline.service', () => ({ recordStatusChanged: jest.fn() }));
jest.mock('../../audit-logs/audit-log.service', () => ({ create: jest.fn() }));

const { cancelOrderGroup } = require('../order-group-lifecycle');
const { releaseAvailability } = require('../../availabilities/availability-release.service');

describe('Group cancellation resource ordering', () => {
  beforeEach(() => jest.clearAllMocks());

  it('locks all reservation assets in UUID order before changing any child', async () => {
    const steps = [];
    const tx = {
      $queryRaw: jest.fn(async (query) => {
        steps.push(query.join(' '));
        return [];
      }),
      orderGroup: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'group',
          status: 'PENDING_PAYMENT',
          buyerId: 'buyer',
          orders: [
            {
              id: 'first-child',
              availabilityId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
              vendorId: 'seller-b'
            },
            {
              id: 'second-child',
              availabilityId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
              vendorId: 'seller-a'
            }
          ]
        }),
        update: jest.fn()
      },
      order: {
        updateMany: jest.fn(async () => {
          steps.push('child-update');
          return { count: 1 };
        })
      }
    };
    releaseAvailability.mockResolvedValue({ count: 1 });
    await expect(cancelOrderGroup(tx, 'group', { reason: 'MANUAL_CANCEL' })).resolves.toBe(true);
    expect(steps[0]).toContain('order_groups');
    expect(steps[1]).toContain('ORDER BY a.id FOR UPDATE');
    expect(steps[1]).toContain('asset_availabilities');
    expect(steps.indexOf('child-update')).toBe(2);
    expect(releaseAvailability).toHaveBeenCalledTimes(2);
  });
});
