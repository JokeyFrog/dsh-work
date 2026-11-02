from pathlib import Path
import unittest

class PortalCopy(unittest.TestCase):
    def test_functional_and_evidenced_copy(self):
        text = '\n'.join(p.read_text() for p in Path('web').glob('*.tsx'))
        for phrase in ['配置你的助理', '首次登录 / 助理配置', '赋能', '一站式', '无缝', '保驾护航', '密码仅用于当次登录', '云端已验证成功', '留空查看根目录']:
            self.assertNotIn(phrase, text)
        for phrase in ['尚未同步', '尚未连接', '待核对', '模拟数据 · 仅用于界面回归', '创建日程不等于占用会议室', '公司认证程序的钥匙串凭据保留', '一次完成 HikLink 与 HikBot 认证', 'amr-test-work', '我的空间', '我分享的', '与我分享', '我的收藏', '回收站', '重新下载', '所在目录', '项目助理模型', '助理与自动处理']:
            self.assertIn(phrase, text)

if __name__ == '__main__':
    unittest.main()
