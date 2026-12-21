# request-bestX

> 专为 **uni-app X / UTS** 打造的跨端 HTTP 网络请求与声明式状态机引擎。
> 纯原生 `uni.request` 驱动，零第三方依赖，全平台零报错。

---

## 一、怎么用

### 1. 创建 HTTP 实例

```uts
// src/http/instances/default.uts
import { createHttpClient } from '@/uni_modules/request-bestX/index.uts';
import type {
  HttpClient,
  HttpClientOptions,
  HttpRequestConfig,
  RespondedOptions
} from '@/uni_modules/request-bestX/index.uts';

const options: HttpClientOptions = {
  // 必填：接口根地址
  baseURL: 'https://api.example.com',
  timeout: 10000,
  // 可选：前置拦截器（注入 Token 等）
  beforeRequest: (config: HttpRequestConfig): void => {
    const header: UTSJSONObject = config.header ?? ({} as UTSJSONObject);
    const token = uni.getStorageSync('token');
    if (token != null && `${token}` != '') {
      header['Authorization'] = 'Bearer ' + `${token}`;
    }
    config.header = header;
  },
  // 可选：后置拦截器（统一解包 / 错误处理 / 收尾）
  responded: {
    onSuccess: (data: any, _config: HttpRequestConfig): any => {
      // 可统一解包 { code, data, message }，直接返回业务数据
      return data;
    },
    onError: (err: any, _config: HttpRequestConfig): void => {
      console.error('[http] 请求失败：', err);
    },
    onComplete: (_config: HttpRequestConfig): void => {}
  } as RespondedOptions
} as HttpClientOptions;

// 导出单例：拦截器、缓存、去重都挂在这个实例上
export const http: HttpClient = createHttpClient(options);
```

多域名场景各建一个实例即可，实例之间拦截器、缓存与并发去重互相隔离。

### 2. 发起请求

```uts
// GET（params 自动拼接到 URL query）
const users = await http.get<Array<User>>('/users', {
  params: { status: 'active' }
} as HttpRequestConfig);

// POST（第二参为请求体，第三参为配置项）
const newUser = await http.post<User>('/users', { name: 'Alice' });

// 文件上传
const url = await http.upload<string>('/upload', {
  filePath: 'file://path/to/avatar.png',
  name: 'file'
} as HttpRequestConfig);

// 文件下载
const dl = await http.downloadFile('https://example.com/file.pdf');
console.log('文件临时保存路径:', dl.tempFilePath);
```

### 3. useQuery 声明式查询

```uts
import { useQuery } from '@/uni_modules/request-bestX';
import type { QueryOptions } from '@/uni_modules/request-bestX';

const userQuery = useQuery<UserInfo>({
  queryKey: ['user', userId],
  queryFn: (): Promise<UserInfo> => fetchUserInfo(userId),
  staleTime: 30000, // 30秒内命中内存缓存，不重复发请求
  retry: 2          // 网络错误自动重试2次
} as QueryOptions<UserInfo>);
```

模板中直接响应式消费：

```html
<view v-if="userQuery.isLoading.value">加载中...</view>
<view v-else-if="userQuery.isError.value">出错了：{{ userQuery.error.value?.message }}</view>
<view v-else>{{ userQuery.data.value?.name }}</view>
```

**响应式动态参数（分页/搜索联动）**：直接把 `ref` 放进 `queryKey`，依赖变化时自动取消旧请求、拉取新数据、维护独立缓存，无需手写 watch：

```uts
const page = ref<number>(1);
const keyword = ref<string>('');

const todoListQuery = useQuery<PageResult<TodoItem>>({
  queryKey: ['todos', 'list', page, keyword],
  queryFn: (): Promise<PageResult<TodoItem>> => fetchTodoList(page.value, keyword.value)
} as QueryOptions<PageResult<TodoItem>>);

// 改页码即自动重拉
page.value = page.value + 1;
```

### 4. useMutation 声明式变更

```uts
import { useMutation, useQueryClient } from '@/uni_modules/request-bestX';
import type { MutationOptions } from '@/uni_modules/request-bestX';

const queryClient = useQueryClient();

const { isPending, mutate, mutateAsync } = useMutation<LoginResult, LoginParams>({
  mutationKey: ['auth', 'login'],
  mutationFn: (variables: LoginParams): Promise<LoginResult> => apiLogin(variables),
  onSuccess(res) {
    uni.showToast({ title: '登录成功！', icon: 'success' });
    queryClient.invalidateQueries(['user']); // 缓存失效并自动后台重拉
  },
  onError(err) {
    uni.showToast({ title: err.message, icon: 'none' });
  }
} as MutationOptions<LoginResult, LoginParams>);

// 触发方式 1：mutate({ username: 'admin', password: '123' })
// 触发方式 2：const res = await mutateAsync({ ... })（自行 try/catch）
```

### 5. QueryClient 与网络管理

```uts
const queryClient = useQueryClient();
queryClient.invalidateQueries(['user']);   // 缓存失效
queryClient.setQueryData(['user', 1], d);  // 手动写缓存（乐观更新）
queryClient.cancelQueries();               // 掐断在飞请求
queryClient.clear();                       // 清空全部缓存

// 网络状态管理（原生对接 uni.onNetworkStatusChange）
onlineManager.isNetworkOnline();           // 是否在线
onlineManager.setOnline(true);             // 手动覆盖（测试用）
```

> 💡 零配置可用：不调用 `app.use(VueQueryPlugin)` 时，`useQueryClient()` 自动回退内置 `defaultQueryClient` 单例。

### 6. AI 大模型流式通信 (requestStream)

```uts
import { requestStream } from '@/uni_modules/request-bestX';
import type { StreamChunk, StreamTask } from '@/uni_modules/request-bestX';

const task: StreamTask = requestStream({
  url: '/api/chat/completions',
  body: JSON.stringify({ prompt: '讲个笑话' }),
  onChunk: (chunk: StreamChunk): void => {
    replyContent.value += chunk.text; // 增量文本已防乱码解码
  },
  onComplete: (): void => {},
  onError: (err: Error): void => {
    console.error('流式传输失败:', err);
  }
});

// 中途停止生成：task.abort();
```

> 💡 使用 `requestStream` 且不想每次传 `customClient` 时，先调用 `setDefaultStreamClient(http)` 注册默认流式客户端。

---

## 二、关键技术设定

| 设定 | 说明 |
| :--- | :--- |
| **纯 uni.request 驱动** | 不依赖任何第三方网络库，Web / Android / iOS / 鸿蒙一套代码全平台一致 |
| **全量 `type` 类型别名** | 严格遵循 uni-app X 强类型规范，杜绝 `interface` 字面量赋值编译报错与 Android `ClassCastException` |
| **TanStack Vue Query 状态机** | 原生实现 `useQuery` / `useMutation` / `QueryClient`：自动缓存、staleTime、gcTime、自动重试、轮询、依赖查询 |
| **请求指纹并发去重** | GET 请求瞬时并发去重（Inflight Deduplication）+ TTL 内存缓存，同请求只发一次 |
| **断网重连自动恢复** | 深度对接 `uni.onNetworkStatusChange` 与 `onlineManager`，`refetchOnReconnect` 默认开启，网络恢复自动后台重拉 |
| **Axios 风格拦截器链** | `beforeRequest` + `responded.onSuccess/onError/onComplete`，支持同步与 Promise 异步中间件 |
| **增量 UTF-8 流式解码** | 内置 `Utf8StreamDecoder`，SSE / NDJSON 打字机输出时防止中文与 Emoji 跨分块截断乱码 |
| **调试与热刷友好** | 原生层不变时 JS 代码可直接在运行基座上热刷新调试 |

---

## 📄 协议

- 遵循 **MIT** 开源协议。
- 专为 **unibestX** 架构设计。
