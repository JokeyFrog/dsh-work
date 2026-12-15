from pathlib import Path
import unittest

class PortalCopy(unittest.TestCase):
    def test_functional_and_evidenced_copy(self):
        text = '\n'.join(p.read_text(encoding='utf-8') for p in Path('web').glob('*.tsx'))
        for phrase in ['微信小游戏打通', '微信体验版上传成功', '配置你的助理', '首次登录 / 助理配置', '赋能', '一站式', '无缝', '保驾护航', '密码仅用于当次登录', '云端已验证成功', '留空查看根目录', 'OA 登录', 'HikBot 通道', '定时整理所有新消息']:
            self.assertNotIn(phrase, text, f'退役或不准确文案：{phrase}')
        for phrase in ['发行与运营', '打开 Codex 草稿', '发布核对', '微信开发版', '搜索执行记录', '尚未连接', '待核对', '模拟数据 · 仅用于界面回归', '小游戏工作台', '案例素材库', '确认生成待办', '下载原生模板', 'amr-test-work', '平台访问凭证', '项目执行模型', '事项回顾模型', '执行底座', 'Codex CLI', 'Responses 协议模型与凭据']:
            self.assertIn(phrase, text, f'缺少当前功能文案：{phrase}')

if __name__ == '__main__':
    unittest.main()
