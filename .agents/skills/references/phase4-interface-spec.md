# 阶段4：接口规范文档

## 触发条件
已有模块详细设计，需要正式化接口规范，支持团队并行开发。

## 输出模板

```
# [系统/模块名称] 接口规范文档 v1.0

## 1. 文档范围
本文档定义以下接口：
- 内部接口：[模块间接口]
- 外部接口：[系统间接口]

## 2. 通用约定

### 2.1 错误处理约定
- 函数返回值约定（0=成功，负数=错误码）
- 错误日志格式
- 异常传播规则

### 2.2 线程安全约定
- 哪些接口是线程安全的
- 需要调用方加锁的接口
- 回调函数约束

### 2.3 版本兼容策略
- 语义版本号规则（MAJOR.MINOR.PATCH）
- 向后兼容承诺
- 废弃接口处理流程

---

## 3. 本体软件内部接口

### 3.1 消息定义（Protobuf / 自定义格式）

```protobuf
// 文件：messages/motion_control.proto
syntax = "proto3";
package robot.motion;

// [消息名称]
message [MessageName] {
    [type] [field_name] = [tag];  // 说明，单位，范围
    // ...
}
```

### 3.2 共享内存接口

```c
// 数据结构定义
typedef struct __attribute__((packed)) {
    // 字段：说明，单位
} SharedMemName;

// 访问规则：
// - 写入方：[模块名]
// - 读取方：[模块名列表]
// - 同步机制：[互斥锁/原子操作/无锁队列]
// - 更新频率：X Hz
```

### 3.3 函数调用接口

```c
// ============================================================
// 接口名称：[功能描述]
// 调用方：[模块A]
// 提供方：[模块B]
// 调用频率：X Hz / 事件驱动
// 线程安全：是/否
// ============================================================

/**
 * @brief [接口功能]
 * @param[in]  input_param  [说明] (单位: X, 范围: [min, max])
 * @param[out] output_param [说明]
 * @return 0=成功, -EINVAL=无效参数, -ETIMEDOUT=超时
 */
int api_function_name(InputType input_param, OutputType* output_param);
```

---

## 4. 本体与APP通信接口

### 4.1 通信协议栈
- 传输层：[TCP/UDP/WebSocket]
- 消息格式：[JSON/Protobuf/自定义二进制]
- 端口：

### 4.2 消息格式定义

```json
// 消息头（所有消息通用）
{
  "msg_id": "uint32, 消息ID",
  "msg_type": "uint16, 消息类型枚举",
  "timestamp": "uint64, Unix时间戳毫秒",
  "seq_num": "uint32, 序列号"
}

// 具体消息示例
// 类型: MSG_ROBOT_STATUS (0x0001)
{
  "header": { ... },
  "data": {
    "position": {"x": "float, m", "y": "float, m", "yaw": "float, rad"},
    "battery_soc": "float, 0-1",
    "mode": "uint8, 运行模式枚举"
  }
}
```

### 4.3 控制指令接口
（列出所有从APP下发到本体的指令）

### 4.4 状态上报接口
（列出所有从本体上报到APP的数据）

---

## 5. 本体与云平台接口

### 5.1 RESTful API

```yaml
# OpenAPI 3.0 格式

openapi: "3.0.0"
paths:
  /api/v1/[resource]:
    post:
      summary: [功能]
      requestBody:
        content:
          application/json:
            schema:
              type: object
              required: [field1]
              properties:
                field1:
                  type: string
                  description: 说明
      responses:
        "200":
          description: 成功
        "400":
          description: 参数错误
```

### 5.2 WebSocket 实时接口

```
连接地址：ws://[host]/ws/v1/device/{device_id}
认证：首条消息发送 {"type": "auth", "token": "..."}
心跳：每30秒发送 {"type": "ping"}，期望收到 {"type": "pong"}
断线重连：指数退避，最大间隔60秒
```

---

## 6. SDK 接口规范

### 6.1 C++ SDK

```cpp
namespace robot_sdk {

class RobotClient {
public:
    // 生命周期
    explicit RobotClient(const Config& config);
    ~RobotClient();
    
    // 连接管理
    Status connect();
    void disconnect();
    bool isConnected() const;
    
    // 运动控制
    Status setVelocity(float vx, float vy, float wz);
    
    // 任务管理  
    Result<uint32_t> startMission(const Mission& mission);
    Status stopMission(uint32_t mission_id);
    
    // 状态查询
    RobotState getState() const;
    
    // 事件回调
    using StatusCallback = std::function<void(const RobotState&)>;
    void onStatusUpdate(StatusCallback cb);
};

} // namespace robot_sdk
```

### 6.2 Python SDK

```python
class RobotClient:
    """四足机器人 SDK 客户端"""
    
    def connect(self, host: str, port: int = 8080) -> bool:
        """建立连接，返回是否成功"""
    
    def set_velocity(self, vx: float, vy: float, wz: float) -> bool:
        """设置速度指令 (m/s, m/s, rad/s)"""
    
    def start_mission(self, mission: dict) -> int:
        """启动任务，返回任务ID，失败返回-1"""
    
    @property
    def state(self) -> dict:
        """获取最新机器人状态"""
    
    def on_status_update(self, callback: Callable[[dict], None]) -> None:
        """注册状态更新回调"""
```

---

## 7. 安全规范

### 7.1 认证机制
- 本体-APP：[Token/证书/预共享密钥]
- 本体-云平台：[JWT/OAuth2/证书]

### 7.2 加密要求
- 传输加密：TLS 1.3
- 敏感数据存储加密：AES-256

### 7.3 访问控制
（权限矩阵：角色 x 操作）

---

## 8. 性能规范

| 接口类型 | 响应时间 | 吞吐量 | 并发数 |
|---------|---------|-------|-------|
| 本体控制指令 | < 10ms | | |
| 状态查询 | < 50ms | | |
| REST API | < 200ms | 100 req/s | 50 |
| WebSocket 推送 | | 1000 msg/s | 500 |
```

## 执行要点

- 所有接口必须有完整的参数类型、范围说明
- 错误码必须完整定义，不能用"返回错误"模糊描述
- 版本信息必须写在 URL 路径或消息头中
- 给出至少一个调用示例代码
