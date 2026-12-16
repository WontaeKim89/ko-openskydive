from openskydive.agent import _MEMORY_RE
from openskydive.safety import CATEGORY_PATTERNS, SENSITIVE_APP_PATTERN


def test_korean_risky_labels_need_confirmation():
    for category, label in {
        "destructive": "파일 삭제",
        "external": "메시지 보내기 버튼",
        "financial": "결제하기",
        "system": "시스템 종료",
    }.items():
        assert CATEGORY_PATTERNS[category].search(label), (category, label)
    # Plain app quit or opening things must not trigger confirmations.
    assert not any(p.search("앱 종료") or p.search("메모 열기") for p in CATEGORY_PATTERNS.values())
    assert SENSITIVE_APP_PATTERN.search("시스템 설정")


def test_korean_memory_command():
    assert _MEMORY_RE.match("기억해줘: 나는 서울에 산다").group(1) == "나는 서울에 산다"
