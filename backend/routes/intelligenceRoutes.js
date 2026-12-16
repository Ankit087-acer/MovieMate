const express = require('express');
const authMiddleware = require('../middleware/auth');
const {
    searchSemantically,
    getRecommendations,
    getTasteProfile
} = require('../controllers/intelligenceController');

const router = express.Router();

router.get('/semantic-search', searchSemantically);
router.get('/recommendations', authMiddleware, getRecommendations);
router.get('/taste-profile', authMiddleware, getTasteProfile);

module.exports = router;
