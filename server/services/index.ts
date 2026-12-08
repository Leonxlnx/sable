import type { App } from '../app';
import { registerBackdrop } from './backdrop';
import { registerCapture } from './capture';
import { registerConfig } from './config';
import { registerCustom } from './custom';
import { registerDevice } from './device';
import { registerDisk } from './disk';
import { registerFiles } from './files';
import { registerFs } from './fs';
import { registerGit } from './git';
import { registerMemory } from './memory';
import { registerPhone } from './phone';
import { registerExport } from './export';
import { registerProfile } from './profile';
import { registerPrompts } from './prompts';
import { registerPulls } from './pulls';
import { registerScripts } from './scripts';
import { registerSearch } from './search';
import { registerSeen } from './seen';
import { registerTerm } from './term';
import { registerThumbs } from './thumbs';
import { registerWidgetPictures } from './widget-pictures';
import { registerUsage } from './usage';

export interface ServiceOptions {
  /** User home for fs.roots and user-scope memory files (defaults to os.homedir(); tests override it). */
  userHome?: string;
}

/** Registers workspace services (files, git, terminal, memory) on the app. */
export function registerServices(app: App, opts: ServiceOptions = {}) {
  registerFs(app, { home: opts.userHome });
  registerFiles(app);
  registerGit(app);
  registerTerm(app);
  registerScripts(app);
  registerMemory(app, { home: opts.userHome });
  registerConfig(app, { home: opts.userHome });
  registerBackdrop(app);
  registerUsage(app, { home: opts.userHome });
  registerDevice(app);
  // SABLE_WEB_LOOPBACK=1 (checks of the packaged app off-screen): web access listens on 127.0.0.1 only and
  // admits a browser told that the LAN address points there, so Windows never asks about its firewall.
  registerPhone(app, process.env.SABLE_WEB_LOOPBACK === '1' ? { web: { loopback: true } } : {});
  registerProfile(app);
  registerCapture(app);
  registerSearch(app);
  registerExport(app);
  registerPrompts(app);
  registerWidgetPictures(app, registerThumbs(app));
  registerCustom(app);
  registerDisk(app);
  registerPulls(app);
  registerSeen(app);
}
