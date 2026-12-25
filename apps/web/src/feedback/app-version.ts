/**
 * 应用版本的唯一来源：`apps/web/package.json` 的 `version`。
 * 反馈预填与页面展示都读这一个值，避免另设常量后与发布记录脱节。
 */
import { version } from '../../package.json';

export const APP_VERSION = version;
