export function diagnostic(error) {
  return {
    code: error?.code ?? 'INVALID',
    path: error?.path ?? '$',
    message: error?.message ?? 'Не удалось прочитать данные',
    ...(Number.isInteger(error?.position) && { position: error.position }),
    trace: error?.trace ?? error?.cause?.trace ?? [],
  }
}
