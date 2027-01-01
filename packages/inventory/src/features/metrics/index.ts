/** Count variants with 1 to 5 available units summed over active warehouses. */
export async function getInventoryLowStockCount(): Promise<number> {
  const { getLowStockCountRaw } = await import('@findeg/db/queries');
  return getLowStockCountRaw();
}
