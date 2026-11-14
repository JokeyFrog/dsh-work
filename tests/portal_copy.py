from pathlib import Path
import unittest

class PortalCopy(unittest.TestCase):
    def test_functional_and_evidenced_copy(self):
        text = '\n'.join(p.read_text() for p in Path('web').glob('*.tsx'))
        for phrase in ['配置你的助理', '首次登录 / 助理配置', '赋能', '一站式', '无缝', '保驾护航', '密码仅用于当次登录', '云端已验证成功', '留空查看根目录']:
            self.assertFalse(phrase in text, f'退役或不准确文案：{phrase}')
        for phrase in ['尚未同步', '尚未连接', '待核对', '模拟数据 · 仅用于界面回归', '创建日程不等于占用会议室', 'OA 密码由 DSH 原生凭据服务保存', '一次完成 HikLink 与 HikBot 认证', 'amr-test-work', '我的空间', '我分享的', '与我分享', '我的收藏', '回收站', '重新下载', '项目执行模型', '自动处理规则', '执行底座', 'Codex CLI', 'Responses 协议模型与凭据']:
            self.assertTrue(phrase in text, f'缺少当前功能文案：{phrase}')

if __name__ == '__main__':
    unittest.main()
