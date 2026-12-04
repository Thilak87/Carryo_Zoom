from flask import request
from flask_socketio import emit, join_room, leave_room
from models import db, User, Meeting
from datetime import datetime

# meeting_code -> { peer_id: { 'user_id': uid, 'display_name': name, 'hand_raised': bool, 'is_muted': bool, 'video_off': bool, 'sid': sid } }
active_meetings = {}

def cleanup_meeting_disconnect(socketio, peer_id):
    """Remove disconnected peer from any active meetings and notify rooms."""
    for code, participants in list(active_meetings.items()):
        if peer_id in participants:
            left_participant = participants.pop(peer_id)
            room = f"meeting_{code}"
            socketio.emit('participant_left', {
                'peer_id': peer_id,
                'display_name': left_participant.get('display_name')
            }, room=room)
            if not participants:
                del active_meetings[code]

def register_meeting_sockets(socketio):

    @socketio.on('join_meeting')
    def handle_join_meeting(data):
        meeting_code = data.get('meeting_code')
        user_id = data.get('user_id')
        display_name = data.get('display_name', 'Guest')
        avatar_color = data.get('avatar_color', '#0E71EB')
        peer_id = request.sid

        if not meeting_code:
            return

        room = f"meeting_{meeting_code}"
        join_room(room)

        if meeting_code not in active_meetings:
            active_meetings[meeting_code] = {}

        # Add participant
        active_meetings[meeting_code][peer_id] = {
            'peer_id': peer_id,
            'user_id': user_id,
            'display_name': display_name,
            'avatar_color': avatar_color,
            'hand_raised': False,
            'is_muted': False,
            'video_off': False,
            'sid': peer_id
        }

        # Send existing participant list to newly joined peer
        existing_peers = [p for pid, p in active_meetings[meeting_code].items() if pid != peer_id]
        emit('existing_participants', {
            'participants': existing_peers,
            'your_peer_id': peer_id
        })

        # Announce new peer to the others in the meeting
        emit('participant_joined', {
            'participant': active_meetings[meeting_code][peer_id]
        }, room=room, include_self=False)

    @socketio.on('leave_meeting')
    def handle_leave_meeting(data):
        meeting_code = data.get('meeting_code')
        peer_id = request.sid
        room = f"meeting_{meeting_code}"

        if meeting_code in active_meetings and peer_id in active_meetings[meeting_code]:
            left_participant = active_meetings[meeting_code].pop(peer_id)
            leave_room(room)
            emit('participant_left', {
                'peer_id': peer_id,
                'display_name': left_participant.get('display_name')
            }, room=room)
            
            if not active_meetings[meeting_code]:
                del active_meetings[meeting_code]

    @socketio.on('webrtc_signal')
    def handle_webrtc_signal(data):
        target_peer_id = data.get('target_peer_id')
        signal = data.get('signal')
        sender_peer_id = request.sid

        if target_peer_id:
            # Deliver directly to target peer
            emit('webrtc_signal', {
                'sender_peer_id': sender_peer_id,
                'signal': signal
            }, room=target_peer_id)

    @socketio.on('meeting_chat_message')
    def handle_meeting_chat(data):
        meeting_code = data.get('meeting_code')
        message = data.get('message', '').strip()
        sender_name = data.get('sender_name', 'Participant')
        timestamp = datetime.now().strftime('%I:%M %p')

        if meeting_code and message:
            room = f"meeting_{meeting_code}"
            emit('new_meeting_chat_message', {
                'sender_name': sender_name,
                'message': message,
                'timestamp': timestamp,
                'peer_id': request.sid
            }, room=room)

    @socketio.on('toggle_hand_raise')
    def handle_hand_raise(data):
        meeting_code = data.get('meeting_code')
        peer_id = request.sid
        
        if meeting_code in active_meetings and peer_id in active_meetings[meeting_code]:
            current = active_meetings[meeting_code][peer_id]['hand_raised']
            active_meetings[meeting_code][peer_id]['hand_raised'] = not current
            room = f"meeting_{meeting_code}"
            emit('participant_hand_status', {
                'peer_id': peer_id,
                'display_name': active_meetings[meeting_code][peer_id]['display_name'],
                'hand_raised': not current
            }, room=room)

    @socketio.on('send_meeting_reaction')
    def handle_meeting_reaction(data):
        meeting_code = data.get('meeting_code')
        emoji = data.get('emoji', '👍')
        sender_name = data.get('sender_name', 'Someone')
        
        if meeting_code:
            room = f"meeting_{meeting_code}"
            emit('floating_reaction', {
                'emoji': emoji,
                'sender_name': sender_name,
                'peer_id': request.sid
            }, room=room)

    @socketio.on('host_mute_participant')
    def handle_host_mute(data):
        meeting_code = data.get('meeting_code')
        target_peer_id = data.get('target_peer_id')
        
        if target_peer_id:
            emit('force_mute_by_host', {'meeting_code': meeting_code}, room=target_peer_id)
