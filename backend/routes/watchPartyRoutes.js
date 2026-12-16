const express = require('express');
const registerWatchParty = require('../socket/watchParty');

const router = express.Router();

router.get('/stats', (req, res) => {
    res.json(registerWatchParty.getWatchPartyStats());
});

router.get('/rooms/:roomCode', (req, res) => {
    const metadata = registerWatchParty.getRoomMetadata(req.params.roomCode);
    if (!metadata) {
        return res.status(404).json({
            exists: false,
            message: 'Watch party room not found.'
        });
    }
    return res.json({
        exists: true,
        ...metadata
    });
});

module.exports = router;
