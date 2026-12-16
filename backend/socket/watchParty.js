const crypto = require('crypto');

const rooms = new Map();
const MAX_PARTICIPANTS = 20;
const MAX_MESSAGE_LENGTH = 500;
const MAX_CHAT_HISTORY = 50;

const normalizeName = (name) => (typeof name === 'string' ? name.trim().slice(0, 40) : '');
const normalizeRoomCode = (code) => (typeof code === 'string' ? code.trim().toUpperCase() : '');

const isValidVideoUrl = (value) => {
    if (typeof value !== 'string' || value.length > 2048) return false;
    if (!value) return true;
    try {
        return ['http:', 'https:'].includes(new URL(value).protocol);
    } catch {
        return false;
    }
};

const makeRoomCode = () => {
    let code;
    do {
        code = crypto.randomBytes(5).toString('base64url').slice(0, 8).toUpperCase();
    } while (rooms.has(code));
    return code;
};

const roomUsers = (room) => [...room.users.values()];

const getVideoSnapshot = (room) => ({
    ...room.videoState,
    currentTime: room.videoState.action === 'play'
        ? room.videoState.currentTime + (Date.now() - room.videoState.updatedAt) / 1000
        : room.videoState.currentTime
});

const getRoomMetadata = (requestedCode) => {
    const roomCode = normalizeRoomCode(requestedCode);
    const room = rooms.get(roomCode);
    if (!room) return null;
    return {
        roomCode,
        participantCount: room.users.size,
        maxParticipants: MAX_PARTICIPANTS,
        isFull: room.users.size >= MAX_PARTICIPANTS,
        hasVideo: Boolean(room.videoState.videoUrl),
        createdAt: room.createdAt
    };
};

const getWatchPartyStats = () => {
    let totalParticipants = 0;
    for (const room of rooms.values()) {
        totalParticipants += room.users.size;
    }
    return {
        activeRooms: rooms.size,
        totalParticipants
    };
};

const leaveRoom = (io, socket) => {
    const roomCode = socket.data.watchPartyRoom;
    if (!roomCode) return;

    const room = rooms.get(roomCode);
    socket.data.watchPartyRoom = null;
    socket.leave(roomCode);
    if (!room) return;

    room.users.delete(socket.id);
    if (room.users.size === 0) {
        rooms.delete(roomCode);
        io.to(roomCode).emit('room-closed');
        return;
    }

    if (room.hostId === socket.id) {
        room.hostId = room.users.keys().next().value;
        room.users.get(room.hostId).isHost = true;
    }
    io.to(roomCode).emit('user-left', { users: roomUsers(room) });
};

const registerWatchParty = (io, socket) => {
    socket.on('create-room', ({ hostName, videoUrl } = {}, acknowledge = () => {}) => {
        const name = normalizeName(hostName);
        if (!name) return acknowledge({ success: false, message: 'Enter your name to create a room.' });
        if (!isValidVideoUrl(videoUrl || '')) {
            return acknowledge({ success: false, message: 'Enter a valid HTTP or HTTPS video URL.' });
        }

        leaveRoom(io, socket);
        const roomCode = makeRoomCode();
        const user = { id: socket.id, name, isHost: true, joinedAt: new Date().toISOString() };
        const room = {
            hostId: socket.id,
            users: new Map([[socket.id, user]]),
            messages: [],
            createdAt: new Date().toISOString(),
            videoState: {
                videoUrl: videoUrl || '',
                action: 'pause',
                currentTime: 0,
                updatedAt: Date.now()
            }
        };
        rooms.set(roomCode, room);
        socket.join(roomCode);
        socket.data.watchPartyRoom = roomCode;
        acknowledge({
            success: true,
            roomCode,
            users: roomUsers(room),
            videoState: getVideoSnapshot(room),
            messages: room.messages
        });
    });

    socket.on('join-room', ({ roomCode: requestedCode, userName } = {}, acknowledge = () => {}) => {
        const roomCode = normalizeRoomCode(requestedCode);
        const name = normalizeName(userName);
        const room = rooms.get(roomCode);
        if (!name) return acknowledge({ success: false, message: 'Enter your name to join a room.' });
        if (!room) return acknowledge({ success: false, message: 'Room not found. Check the invite code.' });
        if (room.users.size >= MAX_PARTICIPANTS) {
            return acknowledge({ success: false, message: 'This room is full.' });
        }
        if (socket.data.watchPartyRoom === roomCode) {
            return acknowledge({
                success: true,
                roomCode,
                users: roomUsers(room),
                videoState: getVideoSnapshot(room),
                messages: room.messages
            });
        }

        leaveRoom(io, socket);
        room.users.set(socket.id, {
            id: socket.id,
            name,
            isHost: false,
            joinedAt: new Date().toISOString()
        });
        socket.join(roomCode);
        socket.data.watchPartyRoom = roomCode;
        acknowledge({
            success: true,
            roomCode,
            users: roomUsers(room),
            videoState: getVideoSnapshot(room),
            messages: room.messages
        });
        socket.to(roomCode).emit('user-joined', { users: roomUsers(room) });
    });

    socket.on('sync-video', ({ roomCode: requestedCode, action, currentTime, videoUrl } = {}) => {
        const roomCode = normalizeRoomCode(requestedCode);
        const room = rooms.get(roomCode);
        if (!room || socket.data.watchPartyRoom !== roomCode) return;
        if (!['play', 'pause', 'seek', 'change-video'].includes(action)) return;

        if (action === 'change-video') {
            if (!isValidVideoUrl(videoUrl) || !videoUrl) return;
            room.videoState.videoUrl = videoUrl;
            room.videoState.currentTime = 0;
        }
        if (['play', 'pause', 'seek'].includes(action)) {
            if (!Number.isFinite(currentTime) || currentTime < 0) return;
            room.videoState.currentTime = currentTime;
        }
        room.videoState.action = action === 'change-video' ? 'pause' : action;
        room.videoState.updatedAt = Date.now();
        socket.to(roomCode).emit('video-synced', getVideoSnapshot(room));
    });

    socket.on('request-sync', ({ roomCode: requestedCode } = {}, acknowledge = () => {}) => {
        const roomCode = normalizeRoomCode(requestedCode || socket.data.watchPartyRoom);
        const room = rooms.get(roomCode);
        if (!room || socket.data.watchPartyRoom !== roomCode) {
            return acknowledge({ success: false, message: 'Not in an active room.' });
        }
        const snapshot = getVideoSnapshot(room);
        if (typeof socket.emit === 'function') {
            socket.emit('video-synced', snapshot);
        }
        return acknowledge({ success: true, videoState: snapshot });
    });

    socket.on('send-message', ({ roomCode: requestedCode, message } = {}) => {
        const roomCode = normalizeRoomCode(requestedCode);
        const room = rooms.get(roomCode);
        const user = room && room.users.get(socket.id);
        const text = typeof message === 'string' ? message.trim().slice(0, MAX_MESSAGE_LENGTH) : '';
        if (!room || !user || socket.data.watchPartyRoom !== roomCode || !text) return;

        const payload = {
            id: crypto.randomUUID(),
            userName: user.name,
            userId: socket.id,
            message: text,
            createdAt: new Date().toISOString()
        };

        room.messages.push(payload);
        if (room.messages.length > MAX_CHAT_HISTORY) {
            room.messages.shift();
        }

        io.to(roomCode).emit('receive-message', payload);
    });

    socket.on('typing', ({ roomCode: requestedCode, isTyping } = {}) => {
        const roomCode = normalizeRoomCode(requestedCode || socket.data.watchPartyRoom);
        const room = rooms.get(roomCode);
        const user = room && room.users.get(socket.id);
        if (!room || !user || socket.data.watchPartyRoom !== roomCode) return;

        socket.to(roomCode).emit('user-typing', {
            userId: socket.id,
            userName: user.name,
            isTyping: Boolean(isTyping)
        });
    });

    socket.on('leave-room', () => leaveRoom(io, socket));
    socket.on('disconnect', () => leaveRoom(io, socket));
};

registerWatchParty.getRoomMetadata = getRoomMetadata;
registerWatchParty.getWatchPartyStats = getWatchPartyStats;

module.exports = registerWatchParty;
