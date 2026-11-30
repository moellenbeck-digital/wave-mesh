import type { ManagementController } from "./management.ts";

export interface ManagementWindow {
  open(): void;
  update(): void;
  destroy(): void;
}

export async function createManagementWindow(
  model: ManagementController,
  openUrl: (url: string) => void,
  platform: NodeJS.Platform = process.platform,
): Promise<ManagementWindow | null> {
  if (platform === "darwin") {
    const { MacosManagementWindow } = await import("./management-macos.ts");
    return new MacosManagementWindow(model, openUrl);
  }
  if (platform === "win32") {
    const { WindowsManagementWindow } = await import("./management-win32.ts");
    return new WindowsManagementWindow(model, openUrl);
  }
  if (platform === "linux") {
    const { GtkManagementWindow } = await import("./management-gtk.ts");
    return new GtkManagementWindow(model, openUrl);
  }
  return null;
}
