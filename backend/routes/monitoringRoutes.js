const express = require('express');
const auth = require('../middleware/auth');
const admin = require('../middleware/admin');
const {
    getMetrics,
    getPrometheusMetrics,
    getHealth,
    flushTmdbCache
} = require('../controllers/monitoringController');

const router = express.Router();

router.get('/metrics', getMetrics);
router.get('/prometheus', getPrometheusMetrics);
router.get('/health', getHealth);
router.post('/cache/flush', auth, admin, flushTmdbCache);

module.exports = router;
