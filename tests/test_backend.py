import os
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent / "backend"
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

os.environ["REQUIRE_AUTH_HEADER"] = "true"
os.environ["DATA_DIR"] = str(Path(__file__).resolve().parent / "_tmp_data")
os.environ["DB_PATH"] = str(Path(__file__).resolve().parent / "_tmp_data" / "test.db")

from fastapi.testclient import TestClient  # noqa: E402

from app.haproxy_mgr import patch_haproxy_server_line  # noqa: E402
from app.hardware_tuner import HardwareSpec, compute_tuned_profile  # noqa: E402
from app.main import app  # noqa: E402
from app.security import SlidingWindowRateLimiter, assert_ru_opsec  # noqa: E402
from app.vless_mgr import VLESS_PARAM_CATALOG, VLESS_PRESETS  # noqa: E402


class MeshPulseBackendTests(unittest.TestCase):
    def setUp(self) -> None:
        self.client = TestClient(app)

    def test_health_and_security_headers(self) -> None:
        r = self.client.get("/api/health")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["status"], "ok")
        self.assertEqual(r.headers.get("X-Content-Type-Options"), "nosniff")
        self.assertEqual(r.headers.get("X-Frame-Options"), "DENY")
        self.assertIn("default-src 'self'", r.headers.get("Content-Security-Policy", ""))

    def test_unauthenticated_api_returns_silent_404(self) -> None:
        r = self.client.get("/api/nodes")
        self.assertEqual(r.status_code, 404)
        self.assertEqual(r.text, "")

    def test_csrf_required_for_mutations(self) -> None:
        headers = {"X-Token-User-Name": "admin"}
        r = self.client.post("/api/nodes", headers=headers, json={
            "name": "Test", "role": "exit", "ip": "203.0.113.10"
        })
        self.assertEqual(r.status_code, 403)

    def test_ru_opsec_guard_blocks_forbidden_terms(self) -> None:
        assert_ru_opsec("haproxy -c -f /etc/haproxy/haproxy.cfg && systemctl reload haproxy")
        for bad in ("grep vless /etc/config", "docker logs xray", "restart remnanode"):
            with self.assertRaises(ValueError):
                assert_ru_opsec(bad)

    def test_rate_limiter_sliding_window(self) -> None:
        lim = SlidingWindowRateLimiter(max_requests=2, window_seconds=10)
        self.assertTrue(lim.allow("1.2.3.4", now=1.0))
        self.assertTrue(lim.allow("1.2.3.4", now=2.0))
        self.assertFalse(lim.allow("1.2.3.4", now=3.0))
        self.assertTrue(lim.allow("1.2.3.4", now=12.0))

    def test_hardware_tuner_scales_properly(self) -> None:
        small = compute_tuned_profile(HardwareSpec(vcpu=1, ram_mb=967, has_aes=True, dual_ip=False, role="bridge"))
        self.assertEqual(small.rp_filter, 1)
        self.assertEqual(small.nf_conntrack_max, 262144)

        big_dual = compute_tuned_profile(HardwareSpec(vcpu=4, ram_mb=8192, has_aes=True, dual_ip=True, role="exit"))
        self.assertEqual(big_dual.rp_filter, 2)
        self.assertGreater(big_dual.nf_conntrack_max, small.nf_conntrack_max)
        self.assertGreater(big_dual.gomemlimit_mib, small.gomemlimit_mib)

    def test_haproxy_server_line_patcher(self) -> None:
        cfg = (
            "backend be_cdn_eu\n"
            "    server eu_node 203.0.113.5:8446 ssl verify required alpn h2 weight 100\n"
            "    server other 198.51.100.2:8446 ssl verify required alpn h2\n"
        )
        out, changed = patch_haproxy_server_line(cfg, "203.0.113.5", weight=50, is_backup=True, is_disabled=True)
        self.assertEqual(changed, 1)
        self.assertIn("weight 50 backup disabled", out)
        self.assertNotIn("weight 100", out)
        self.assertIn("198.51.100.2:8446", out)

    def test_vless_catalog_and_presets(self) -> None:
        self.assertGreaterEqual(len(VLESS_PARAM_CATALOG), 15)
        self.assertGreaterEqual(len(VLESS_PRESETS), 3)
        headers = {"X-Token-User-Name": "admin"}
        r = self.client.get("/api/vless/catalog", headers=headers)
        self.assertEqual(r.status_code, 200)
        self.assertIn("presets", r.json())


if __name__ == "__main__":
    unittest.main()
