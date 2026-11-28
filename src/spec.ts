import { parse as parseYaml, stringify } from "yaml";
import { z } from "zod";

/** Closed set of restriction keys, and the title a later UI shows for each. */
export const RESTRICTIONS = [
  { key: "allowAppInstallation", title: "App Store" },
  { key: "allowUIAppInstallation", title: "App Store on the Home Screen" },
  { key: "allowAppRemoval", title: "Removing apps" },
  { key: "allowAccountModification", title: "Account changes" },
  { key: "allowPasscodeModification", title: "Passcode changes" },
  { key: "allowFingerprintModification", title: "Touch ID and Face ID" },
  { key: "allowEraseContentAndSettings", title: "Erase all content and settings" },
  { key: "allowUIConfigurationProfileInstallation", title: "Installing profiles" },
  { key: "allowWallpaperModification", title: "Wallpaper changes" },
  { key: "forceWiFiPowerOn", title: "Wi-Fi stays on" },
  { key: "forceWiFiToAllowedNetworksOnly", title: "Only installed Wi-Fi networks" },
] as const;

export type RestrictionKey = (typeof RESTRICTIONS)[number]["key"];

/** An allowlist that omits Settings leaves the device with no way to open it. */
export const SETTINGS_BUNDLE_ID = "com.apple.Preferences";

/** The App Store. A store window adds this to an allowlist that omitted it. */
export const APP_STORE_BUNDLE_ID = "com.apple.AppStore";

const restrictionShape = {
  allowAppInstallation: z.boolean().optional(),
  allowUIAppInstallation: z.boolean().optional(),
  allowAppRemoval: z.boolean().optional(),
  allowAccountModification: z.boolean().optional(),
  allowPasscodeModification: z.boolean().optional(),
  allowFingerprintModification: z.boolean().optional(),
  allowEraseContentAndSettings: z.boolean().optional(),
  allowUIConfigurationProfileInstallation: z.boolean().optional(),
  allowWallpaperModification: z.boolean().optional(),
  forceWiFiPowerOn: z.boolean().optional(),
  forceWiFiToAllowedNetworksOnly: z.boolean().optional(),
} satisfies Record<RestrictionKey, z.ZodOptional<z.ZodBoolean>>;

const restrictionsSchema = z.strictObject(restrictionShape);

const applicationSchema = z.strictObject({
  type: z.literal("application"),
  bundleId: z.string().min(1),
});

const folderSchema = z.strictObject({
  type: z.literal("folder"),
  name: z.string().min(1),
  pages: z.array(z.array(applicationSchema).min(1)).min(1),
});

const homeIconSchema = z.discriminatedUnion("type", [applicationSchema, folderSchema]);

const homeScreenSchema = z.strictObject({
  dock: z.array(homeIconSchema).optional(),
  pages: z.array(z.array(homeIconSchema).min(1)).min(1),
});

const appsSchema = z.strictObject({
  mode: z.enum(["allowlist", "denylist"]),
  ids: z.array(z.string().min(1)).min(1),
});

const packageSchema = z.strictObject({
  bundleId: z.string().min(1),
  ipa: z.string().min(1),
});

const wifiSchema = z.strictObject({
  ssid: z.string().min(1),
});

const wallpaperSchema = z.strictObject({
  home: z.string().min(1).optional(),
  lock: z.string().min(1).optional(),
});

export type HomeScreen = z.infer<typeof homeScreenSchema>;
export type HomeIcon = z.infer<typeof homeIconSchema>;

function layoutBundleIds(screen: HomeScreen): string[] {
  const ids: string[] = [];
  const take = (icon: HomeIcon) => {
    if (icon.type === "application") ids.push(icon.bundleId);
    else for (const page of icon.pages) for (const app of page) ids.push(app.bundleId);
  };
  for (const icon of screen.dock ?? []) take(icon);
  for (const page of screen.pages) for (const icon of page) take(icon);
  return ids;
}

export const specSchema = z
  .strictObject({
    name: z.string().min(1),
    id: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "id must be a lowercase slug"),
    ecid: z.string().min(1).optional(),
    restrictions: restrictionsSchema.optional(),
    apps: appsSchema.optional(),
    packages: z.array(packageSchema).min(1).optional(),
    homeScreen: homeScreenSchema.optional(),
    wifi: z.array(wifiSchema).optional(),
    wallpaper: wallpaperSchema.optional(),
  })
  .superRefine((spec, ctx) => {
    if (spec.apps?.mode === "allowlist" && !spec.apps.ids.includes(SETTINGS_BUNDLE_ID)) {
      ctx.addIssue({
        code: "custom",
        path: ["apps", "ids"],
        message: `An allowlist must include ${SETTINGS_BUNDLE_ID}`,
      });
    }
    if (spec.apps?.mode === "allowlist" && spec.homeScreen) {
      const allowed = new Set(spec.apps.ids);
      for (const bundleId of layoutBundleIds(spec.homeScreen)) {
        if (!allowed.has(bundleId)) {
          ctx.addIssue({
            code: "custom",
            path: ["homeScreen"],
            message: `Home Screen lists ${bundleId}, which is not on the allowlist`,
          });
        }
      }
    }
    if (spec.wallpaper && spec.wallpaper.home === undefined && spec.wallpaper.lock === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["wallpaper"],
        message: "wallpaper needs a home path, a lock path, or both",
      });
    }
    // allowAppInstallation false also blocks cfgutil install-app. See ADR-006.
    if (spec.restrictions?.allowAppInstallation === false && spec.packages !== undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["restrictions", "allowAppInstallation"],
        message: "allowAppInstallation false blocks Configurator installs, including these IPAs",
      });
    }
    if (spec.packages !== undefined) {
      const allowed = spec.apps?.mode === "allowlist" ? new Set(spec.apps.ids) : undefined;
      for (const [index, pkg] of spec.packages.entries()) {
        if (allowed?.has(pkg.bundleId)) continue;
        ctx.addIssue({
          code: "custom",
          path: ["packages", index, "bundleId"],
          message: `${pkg.bundleId} is not on the allowlist`,
        });
      }
    }
  });

export type Spec = z.infer<typeof specSchema>;

/** Spec for one apply with the App Store reachable. Not written back to the fleet file. */
export function openStore(spec: Spec): Spec {
  const next: Spec = structuredClone(spec);
  next.restrictions = { ...next.restrictions, allowUIAppInstallation: true };
  if (next.apps?.mode === "allowlist" && !next.apps.ids.includes(APP_STORE_BUNDLE_ID)) {
    next.apps.ids.push(APP_STORE_BUNDLE_ID);
  }
  const denied = next.apps?.mode === "denylist" && next.apps.ids.includes(APP_STORE_BUNDLE_ID);
  const screen = next.homeScreen;
  const first = screen?.pages[0];
  if (screen && first && !denied && !layoutBundleIds(screen).includes(APP_STORE_BUNDLE_ID)) {
    first.push({ type: "application", bundleId: APP_STORE_BUNDLE_ID });
  }
  return next;
}

export const secretsSchema = z.strictObject({
  wifi: z.array(
    z.strictObject({
      ssid: z.string().min(1),
      password: z.string().min(1),
    }),
  ),
});

export type Secrets = z.infer<typeof secretsSchema>;

/** YAML text to a spec. A JSON body parses with `specSchema` itself. */
export function parseSpec(text: string): Spec {
  return specSchema.parse(parseYaml(text));
}

/** Spec to YAML. Comments in the file this replaces are not kept. */
export function serializeSpec(spec: Spec): string {
  return stringify(specSchema.parse(spec));
}

export function parseSecrets(text: string): Secrets {
  return secretsSchema.parse(parseYaml(text));
}
