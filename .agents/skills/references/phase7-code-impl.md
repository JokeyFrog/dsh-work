# 阶段7：代码实现指导

## 触发条件
所有设计文档就绪（详细设计+接口规范+测试设计），准备进入编码阶段。

## 输出模板

```
# [模块名称] 代码实现指导 v1.0

## 1. 开发环境准备

### 1.1 工具链要求
| 工具 | 版本 | 用途 |
|-----|-----|-----|
| 编译器 | GCC 11+ / Clang 14+ | |
| CMake | 3.20+ | 构建 |
| 格式化工具 | clang-format 14 | 代码风格 |
| 静态分析 | clang-tidy 14 | 代码质量 |

### 1.2 依赖安装脚本

```bash
#!/bin/bash
# setup_dev_env.sh

set -e
sudo apt update && sudo apt install -y \
    build-essential cmake \
    clang clang-format clang-tidy \
    libgtest-dev \
    [其他依赖]

echo "✅ 开发环境配置完成"
```

### 1.3 项目结构

```
{module_name}/
├── CMakeLists.txt
├── include/{module_name}/
│   ├── {module_name}.h      # 公开API（严格遵循接口规范）
│   └── types.h              # 公共类型定义
├── src/
│   ├── {module_name}.cpp    # 核心实现
│   └── [子组件].cpp
├── test/
│   ├── CMakeLists.txt
│   ├── test_{module_name}.cpp
│   └── test_data/
└── docs/
    └── README.md
```

---

## 2. 编码规范

### 2.1 命名规范（以C++为例）
```cpp
// 文件名：snake_case.cpp / snake_case.h
// 类名：PascalCase
class GaitGenerator {};

// 函数名：camelCase（C++ / snake_case（C）
void updatePhase();     // C++
void update_phase();    // C

// 成员变量：snake_case + 尾部下划线（C++）
float step_height_;

// 全局常量：k前缀 + PascalCase
const float kMaxVelocity = 2.0f;

// 枚举值：k前缀
enum class GaitType { kWalk, kTrot, kGallop };
```

### 2.2 文件头注释

```cpp
/**
 * @file   {filename}.{ext}
 * @brief  {模块功能简述}
 *
 * 详细说明（可选）
 *
 * @author {作者}
 * @date   {日期}
 */
```

### 2.3 函数注释（仅公开API）

```cpp
/**
 * @brief  更新步态并生成足端轨迹
 * @param[in]  cmd    运动指令（速度分量，单位: m/s / rad/s）
 * @param[in]  state  当前机器人状态
 * @param[out] output 四条腿的轨迹输出
 * @param[in]  dt     时间步长 (s, 范围: [0.0001, 0.01])
 * @return  0 = 成功; 负值 = 错误码 (见 ErrorCode)
 * @note    线程安全：否。调用方负责互斥。
 */
int update(const GaitCommand& cmd, const RobotState& state,
           std::array<FootTrajectory, 4>& output, float dt);
```

---

## 3. 核心实现步骤

### 第1步：实现数据结构和类型定义
严格按照详细设计中的数据结构定义，不要随意增减字段。

### 第2步：实现初始化和析构
确保资源正确申请和释放（RAII原则）。

### 第3步：实现核心算法
按详细设计中的伪代码翻译，不要过度优化（先跑通再优化）。

### 第4步：实现接口函数
严格按照接口规范的函数签名实现，加完整的参数检查。

### 第5步：编写单元测试
边写代码边写测试，不要等代码全写完再补测试。

### 第6步：性能优化
跑性能测试 → 找瓶颈 → 有针对性地优化（用数据说话）。

---

## 4. 关键实现模式

### 4.1 PIMPL 模式（隐藏实现细节）

```cpp
// .h 文件
class GaitGenerator {
public:
    explicit GaitGenerator(const GaitConfig& config);
    ~GaitGenerator();  // 必须在 .cpp 中定义（因为 Impl 不完整）
    int update(...);
    
private:
    struct Impl;
    std::unique_ptr<Impl> impl_;
};

// .cpp 文件
struct GaitGenerator::Impl {
    // 所有内部状态放这里
};
GaitGenerator::~GaitGenerator() = default;  // 让编译器在这里生成析构
```

### 4.2 RAII 资源管理

```cpp
// ❌ 不好的写法
void* buffer = malloc(1024);
process(buffer);
free(buffer);  // 可能被跳过

// ✅ 好的写法
auto buffer = std::make_unique<uint8_t[]>(1024);
process(buffer.get());
// 自动释放
```

### 4.3 错误处理（不抛异常的嵌入式场景）

```cpp
// 每个函数检查返回值
int result = someFunction(param);
if (result != 0) {
    LOG_ERROR("someFunction failed: {}", result);
    return result;  // 传播错误
}
```

### 4.4 性能优化技巧

```cpp
// 避免热路径上的动态内存分配
// ❌ 在控制循环中 new/delete
std::vector<float> temp_data(4);  // 每帧都分配

// ✅ 预分配，复用
class Controller {
    std::array<float, 4> temp_data_;  // 成员变量，只分配一次
};

// 使用查找表替代重复三角函数计算
class SineLUT {
    static constexpr int kSize = 1024;
    std::array<float, kSize> table_;
public:
    float operator()(float phase) const {
        return table_[static_cast<int>(phase * kSize) % kSize];
    }
};
```

---

## 5. 代码审查清单

提交代码前自检：

**功能正确性**
- [ ] 所有函数参数都有边界检查
- [ ] 错误路径都有返回值/错误码
- [ ] 状态机转换完整，无遗漏
- [ ] 算法与详细设计一致

**代码质量**
- [ ] 无编译警告（`-Wall -Wextra`）
- [ ] `clang-tidy` 无高危告警
- [ ] `clang-format` 格式化已应用
- [ ] 无硬编码的魔术数（使用命名常量）

**测试**
- [ ] 新功能有对应单元测试
- [ ] 单元测试覆盖率 ≥ 80%
- [ ] 所有测试通过

**文档**
- [ ] 公开API有Doxygen注释
- [ ] 复杂算法有行内注释（说明"为什么"，不是"做什么"）
- [ ] README 已更新（如有变化）

---

## 6. 调试技巧

```cpp
// 使用 spdlog 分级日志
#include <spdlog/spdlog.h>
spdlog::set_level(spdlog::level::debug);  // 开发时
spdlog::set_level(spdlog::level::warn);   // 部署时

// 关键路径性能埋点
#include <chrono>
auto t0 = std::chrono::steady_clock::now();
// ... 关键代码 ...
auto dt = std::chrono::steady_clock::now() - t0;
spdlog::debug("update took {}us",
    std::chrono::duration_cast<std::chrono::microseconds>(dt).count());
```
```
