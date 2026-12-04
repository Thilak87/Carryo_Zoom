from flask import request
from .chat_sockets import register_chat_sockets, cleanup_chat_disconnect
from .meeting_sockets import register_meeting_sockets, cleanup_meeting_disconnect
from .whiteboard_sockets import register_whiteboard_sockets

def register_all_sockets(socketio):
    register_chat_sockets(socketio)
    register_meeting_sockets(socketio)
    register_whiteboard_sockets(socketio)

    @socketio.on('disconnect')
    def handle_unified_disconnect():
        sid = request.sid
        cleanup_chat_disconnect(socketio, sid)
        cleanup_meeting_disconnect(socketio, sid)

__all__ = ['register_all_sockets']
