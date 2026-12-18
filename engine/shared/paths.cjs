// 用途：按当前环境变量解析 AGH 数据目录的纯路径函数。
'use strict';

/**
 * 插件与中转共用的 AGH 数据目录路径。
 *
 * 原先这里还包含内置浏览器、桌面更新器、配对授权弹窗握手的落盘路径，
 * 那些都属于已删除的桌面端外壳，本模块已收窄为插件真正使用的两处。
 * 均为纯函数（按调用时 env 解析，测试可注入 AGH_HOME）。
 */

const os = require('node:os');
const path = require('node:path');

/** AGH 数据目录：AGH_HOME 可覆盖，缺省 ~/.agh。 */
function aghHome() {
  return process.env.AGH_HOME || path.join(os.homedir(), '.agh');
}

module.exports = { aghHome };
