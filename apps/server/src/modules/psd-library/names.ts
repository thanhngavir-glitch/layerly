const UNIQUE_VIOLATION = '23505';

export function numbered(name: string, number: number): string {
  const dot = name.lastIndexOf('.');
  const end = dot > 0 ? dot : name.length;
  return `${name.slice(0, end)} (${number})${name.slice(end)}`;
}

/** Returns nothing when somebody else was faster and has the name now. */
export async function unlessTaken<T>(write: () => Promise<T | undefined>): Promise<T | undefined> {
  try {
    return await write();
  } catch (error) {
    const { code, cause } = error as { code?: string; cause?: { code?: string } };
    if ((code ?? cause?.code) === UNIQUE_VIOLATION || cause?.code === UNIQUE_VIOLATION)
      return undefined;
    throw error;
  }
}
