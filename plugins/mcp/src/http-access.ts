export class ServiceAccessDenied extends Error {
  override readonly name = 'ServiceAccessDenied';
}

export async function requireServiceAccess(response: Response): Promise<Response> {
  if (response.status === 401 || response.status === 403) {
    await response.body?.cancel().catch(() => undefined);
    throw new ServiceAccessDenied('Service denied access (' + response.status + ')');
  }
  return response;
}
