/** Capture the transport before Stagehand closes and detaches its context. */
export async function detachBrowserConnection<TTransport>(
  browser: { context: { rpcClient: TTransport } },
  closeStagehand: () => Promise<void>,
  closeTransport: (transport: TTransport) => Promise<void>
): Promise<void> {
  const transport = browser.context.rpcClient;
  await closeStagehand();
  await closeTransport(transport);
}
