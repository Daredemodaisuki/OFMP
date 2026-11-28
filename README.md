# Open Fictional Map Pointer (OFMP) 1.0

## 中文
OFMP 是一个离线运行的架空地图编辑器，提供平面地图、星球模式、铁路与工程绘制、图层样式、建筑生成和设施散布功能。桌面端使用 Electron，Android 端使用本地 WebView。

### 使用与打包

新建平面地图或星球，也可以打开已有的 `.ofmp` 项目。星球编辑时先选择一个区域进入局部编辑，再保存修改写回星球。Android 支持横屏、竖屏以及双指移动和缩放。项目内的地图和素材可以通过各端的导入、导出功能交换。

发行包提供 Windows x64、Linux x64 与 Android 版本。解压后运行 Windows 的 OFMP.exe 或 Linux 的 ./OFMP。Android 可直接安装 APK。首次启动使用系统首选语言，中文系统显示中文，其他语言显示英文。更改后记住所选语言。

Windows 桌面构建运行 `build-and-package.cmd`，便携程序位于 `release/native/OFMP-win32-x64/`。Linux 下运行 ./build-and-package.sh。Android 构建需要 Android SDK、Build Tools 和 JDK，从仓库根目录运行 `powershell -ExecutionPolicy Bypass -File scripts/build/build-android.ps1`，输出为 `release/android/OFMP-debug.apk`。有多个设备时，用 `adb -s <serial> install -r release/android/OFMP-debug.apk` 选择安装目标。发行产物由构建生成，Git 忽略 `release/`。

### 开发
```powershell
npm install
npm start
npm test
```

运行时资源位于 `src/`、`assets/`、`electron/` 和 `android/`。建筑模板及预计算运行数据位于 `src/building/runtime-data/`，属于运行时资源。

运行依赖外部样例的测试或样式审查前，将维护者保存的素材放回仓库根目录的 `test-fixtures/`。该目录包含地形样例和样式审查源文件，由维护者单独保管。

参见[使用教程](docs/USER-GUIDE.md)、[逐项工具手册](docs/MAP-TOOLS.md)、[工程绘制与求解](docs/ENGINEERING-TOOL.md)和[建筑生成器](src/building/README.md)。项目源代码按 [MIT 协议](LICENSE)发布，第三方库、样式、符号和数据遵循各自的许可。

## English
OFMP is an offline fictional-map editor with planar and planet views, railway and engineering tools, layer styles, building generation, and facility scattering. The desktop app uses Electron and the Android app uses a local WebView.

### Use and package

Create a planar map or planet, or open an existing `.ofmp` project. In planet mode, select an area to edit locally and save the edits back to the planet. Android supports portrait and landscape layouts with two-finger panning and zooming. Use the import and export tools to exchange projects and assets across platforms.

The release provides Windows x64, Linux x64 and Android builds. Extract the desktop archive and run OFMP.exe on Windows or ./OFMP on Linux. Install the APK on Android. On first launch OFMP uses Chinese on Chinese-language systems and English otherwise. A later language choice is saved.

On Windows, run `build-and-package.cmd` to build the portable desktop app under `release/native/OFMP-win32-x64/`. On Linux, run ./build-and-package.sh. For Android, install the Android SDK, Build Tools, and a JDK, then run `powershell -ExecutionPolicy Bypass -File scripts/build/build-android.ps1` from the repository root. The output is `release/android/OFMP-debug.apk`. If several devices are connected, use `adb -s <serial> install -r release/android/OFMP-debug.apk` to choose a target. Build outputs under `release/` are ignored by Git.

### Development
```powershell
npm install
npm start
npm test
```

Runtime resources live in `src/`, `assets/`, `electron/`, and `android/`. Building templates and precomputed runtime data live in `src/building/runtime-data/` and are required at runtime.

Before running fixture-dependent tests or style audits, restore the separately maintained terrain samples and style reference files into `test-fixtures/` at the repository root.

See the [User Guide](docs/USER-GUIDE.md), [Map Tool Reference](docs/MAP-TOOLS.md), [Engineering and Geometry](docs/ENGINEERING-TOOL.md) and [Building Generator](src/building/README.md). The source code is released under the [MIT License](LICENSE). Third-party libraries, map styles, symbols and datasets follow their respective licenses.
