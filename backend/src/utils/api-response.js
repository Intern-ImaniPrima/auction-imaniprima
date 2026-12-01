function successResponse(res, { statusCode = 200, message = 'Success', data = null } = {}) {
  return res.status(statusCode).json({
    success: true,
    message,
    data
  });
}

function errorResponse(
  res,
  {
    statusCode = 500,
    message = 'Terjadi gangguan pada sistem. Coba lagi sebentar.',
    errors = null,
    requestId = null
  } = {}
) {
  const body = {
    success: false,
    message
  };

  if (errors) {
    body.errors = errors;
  }

  if (requestId) {
    body.requestId = requestId;
  }

  return res.status(statusCode).json(body);
}

module.exports = {
  successResponse,
  errorResponse
};
