// Loading the npm package in Node can start a binary download before the first
// test runs. Require explicit Electron doubles for each desktop integration.
throw new Error('Node 测试不得启动 Electron 下载，请为使用的系统接口提供 vi.mock(\'electron\', …) 替身。')
