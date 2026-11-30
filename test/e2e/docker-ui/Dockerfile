FROM wave-e2e
RUN apt-get update && apt-get install -y --no-install-recommends libgtk-4-1 xvfb xauth dbus-x11 imagemagick xdotool xclip \
    && rm -rf /var/lib/apt/lists/*
ENV GDK_BACKEND=x11
