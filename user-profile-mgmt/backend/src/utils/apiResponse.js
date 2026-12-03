export function success(res, data = {}, statusCode = 200) {
  return res.status(statusCode).json({
    success: true,
    data,
    requestId: res.req?.id ?? res.req?.requestId ?? null,
  });
}

export function created(res, data = {}) {
  return success(res, data, 201);
}

export function accepted(res, data = {}) {
  return success(res, data, 202);
}

export function noContent(res) {
  return res.status(204).send();
}

export function paginated(res, data, pagination) {
  return res.status(200).json({
    success: true,
    data,
    pagination,
    requestId: res.req?.id ?? res.req?.requestId ?? null,
  });
}

