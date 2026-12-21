# 独立识图网关

未配置网关时可以继续编辑图稿。网关要求外部身份平台支持 OIDC Discovery 和公共客户端的 Authorization Code + PKCE (S256)。在身份平台登记回调地址 `http://127.0.0.1:47831/api/auth/callback`，端口与本地服务一致。浏览器使用同一回环地址访问工作台。会话 cookie 需要兼容顶层跨站 GET 回调。

| 服务端环境变量           | 值                                                        |
| ------------------------ | --------------------------------------------------------- |
| SCHEMATIC_OIDC_ISSUER    | 外部 HTTPS issuer                                         |
| SCHEMATIC_OIDC_CLIENT_ID | 已登记的公共客户端 ID                                     |
| SCHEMATIC_OIDC_SCOPE     | 可选的额外 scope，空格分隔。网关已包含 openid             |
| SCHEMATIC_MODEL_BASE_URL | 已授权接收该身份平台访问令牌的 HTTPS API 根地址，包含 /v1 |
| SCHEMATIC_VISION_MODELS  | 明确允许接收图片的视觉模型 ID，逗号分隔                   |

部署者必须确认模型服务校验访问令牌的签发方、受众、有效期和用户权限，且该客户端申请的 scope 对应该模型服务。只接受 OIDC 访问令牌的直接授权，无 API Key 配置。令牌仅在当前服务进程的会话内使用，过期或本地注销后需要重新登录。注销不结束外部平台的登录。

`GET /api/auth/login` 发起登录。`GET /api/auth/status` 返回 configured 和 authenticated。`POST /api/auth/logout` 清理本地会话中的授权。每次显式识图先查询 `GET /models`，仅允许目录与服务端配置的交集，再调用同一服务的 `POST /chat/completions`。模型必须接受 image_url 数据 URL 并返回单一 JSON 对象，响应中的 model 若存在须匹配所选 ID。单图限制 5 MiB，支持 PNG、JPEG 和 WebP，入站校验签名和编码，不解码像素。请求体会发送图像原始字节，包括可能的元数据。识别结果始终需要复核。

离线测试使用模拟的发现、授权码交换和模型服务，覆盖工作台网关逻辑。实际部署另需登录、模型目录与真实图片回测，禁止在回执中记录授权码、令牌或原始身份响应。
