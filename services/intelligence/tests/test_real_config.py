"""The committed configuration of the real dataset loads and names the repositories of SRS §4.6."""

from datetime import UTC, datetime
from pathlib import Path

from cs_intelligence.dataset.config import load_config

CONFIG = Path(__file__).parent.parent / "datasets" / "v1" / "config.toml"


def test_the_real_configuration() -> None:
    config = load_config(CONFIG)

    assert [repository.name for repository in config.repositories] == [
        "idurar/idurar-erp-crm",
        "hackforla/VRMS",
        "danny-avila/LibreChat",
        "growthbook/growthbook",
        "overleaf/overleaf",
    ]
    assert config.cut_off == datetime(2026, 12, 26, tzinfo=UTC)
