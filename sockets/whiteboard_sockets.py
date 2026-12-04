from flask import request
from flask_socketio import emit, join_room, leave_room

# room_id -> list of stroke actions
whiteboard_history = {}

def register_whiteboard_sockets(socketio):

    @socketio.on('join_whiteboard')
    def handle_join_whiteboard(data):
        room_id = data.get('room_id', 'global')
        board_room = f"whiteboard_{room_id}"
        join_room(board_room)
        
        # Send history if available
        strokes = whiteboard_history.get(room_id, [])
        emit('whiteboard_history', {'strokes': strokes})

    @socketio.on('whiteboard_draw')
    def handle_whiteboard_draw(data):
        room_id = data.get('room_id', 'global')
        stroke = data.get('stroke')
        
        if not stroke:
            return
            
        board_room = f"whiteboard_{room_id}"
        if room_id not in whiteboard_history:
            whiteboard_history[room_id] = []
            
        whiteboard_history[room_id].append(stroke)
        
        # Keep history reasonable (last 5000 strokes)
        if len(whiteboard_history[room_id]) > 5000:
            whiteboard_history[room_id] = whiteboard_history[room_id][-3000:]
            
        emit('whiteboard_draw', stroke, room=board_room, include_self=False)

    @socketio.on('whiteboard_clear')
    def handle_whiteboard_clear(data):
        room_id = data.get('room_id', 'global')
        board_room = f"whiteboard_{room_id}"
        whiteboard_history[room_id] = []
        emit('whiteboard_clear', {}, room=board_room)
