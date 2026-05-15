# 地址批量转坐标 (Address Geocoder Web)

上传 CSV 文件，通过高德地图 API 批量将门店地址转换为 GPS 坐标（经纬度），并下载结果。

## 功能

- 输入高德 Web 服务 API Key
- 上传 CSV 文件（自动检测地址列）
- 批量调用高德地理编码 API
- 自动限速（250ms/次），避免触发频率限制
- 重复地址自动缓存去重
- 在原 CSV 中新增「坐标位置」列（格式：`lng,lat`）
- 下载带 BOM 的 UTF-8 CSV（兼容 Excel）

## 快速开始

```bash
# 安装依赖
npm install

# 启动服务
npm start
```

打开 http://localhost:3000 即可使用。

## 部署

### 方案一：Render（推荐，免费）

1. Fork 或推送此仓库到你的 GitHub
2. 在 [Render](https://render.com) 创建 **Web Service**
3. 连接你的 GitHub 仓库
4. 配置：
   - **Start Command**: `npm start`
   - **Plan**: Free
5. 部署完成后即可访问

### 方案二：Railway（免费额度）

1. 推送仓库到 GitHub
2. 在 [Railway](https://railway.app) 创建新项目，选择 **Deploy from GitHub repo**
3. 自动识别 Node.js，无需额外配置

### 方案三：Docker

```bash
docker build -t address-geocoder .
docker run -p 3000:3000 address-geocoder
```

### 方案四：Vercel（需适配）

Vercel 原生不支持长时间运行的 Node.js 服务。如需部署到 Vercel，需要将后端改为 Serverless 函数，见 [vercel-express](https://github.com/vercel/examples/tree/main/nodejs/hello-world/express)。

## 本地开发

```bash
npm install
npm run dev   # 文件修改后自动重启
```

## 技术栈

- **前端**: 原生 HTML + CSS + JavaScript（无框架依赖）
- **后端**: Node.js + Express
- **CSV 处理**: csv-parse / csv-stringify
- **文件上传**: multer

## 高德 API Key 申请

1. 前往 [高德开放平台](https://console.amap.com/dev/key/app) 注册登录
2. 创建 **Web 服务** 类型应用
3. 获取 Key（注意：需要的是「Web 服务 API」的 Key，不是 JS API 的 Key）
4. 在页面中输入 Key 即可使用

## License

MIT
