const HttpError = require('../http-error');
const {
  AUCTION_CONTENTION_MESSAGE,
  isRetryableTransactionError,
  lockAuctionForUpdate,
  rethrowAuctionTransactionError
} = require('../transaction-lock');

describe('Transaction lock utility', () => {
  it('configures a local lock timeout before locking the auction row', async () => {
    const client = {
      $queryRaw: jest.fn().mockResolvedValue([])
    };

    await lockAuctionForUpdate(client, '11111111-1111-4111-8111-111111111111');

    expect(client.$queryRaw).toHaveBeenCalledTimes(2);
  });

  it.each([
    [{ code: 'P2028' }],
    [{ code: 'P2034' }],
    [{ code: 'P2010', meta: { code: '55P03' } }],
    [{ code: 'P2010', meta: { code: '40P01' } }],
    [{ code: '40001' }],
    [{ message: 'PostgresError { code: "40P01", message: "deadlock detected" }' }]
  ])('recognizes retryable database contention errors', (error) => {
    expect(isRetryableTransactionError(error)).toBe(true);
  });

  it('maps transaction contention to a safe conflict response', () => {
    expect(() => rethrowAuctionTransactionError({ code: 'P2034' })).toThrow(
      expect.objectContaining({
        name: 'HttpError',
        statusCode: 409,
        message: AUCTION_CONTENTION_MESSAGE
      })
    );
  });

  it('preserves non-contention errors', () => {
    const error = new HttpError(403, 'Auction management is not allowed');

    expect(() => rethrowAuctionTransactionError(error)).toThrow(error);
  });
});
