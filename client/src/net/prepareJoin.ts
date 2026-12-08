/** Socket authentication and instance lookup are independent. Both must finish
 * before joining; a late connection must close after failure/cancellation. */
export async function prepareJoin<T>(connect: () => Promise<unknown>, locate: () => Promise<T>,
  close: () => void, stale: () => boolean): Promise<T | null> {
  const [socket, instance] = await Promise.allSettled([
    Promise.resolve().then(connect), Promise.resolve().then(locate),
  ]);
  if (stale()) { close(); return null; }
  if (socket.status === 'rejected') { close(); throw socket.reason; }
  if (instance.status === 'rejected') { close(); throw instance.reason; }
  return instance.value;
}
