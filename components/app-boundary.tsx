"use client";

import { Component, type ReactNode } from "react";

export class AppBoundary extends Component<{ children: ReactNode; onHome: () => void; embedded?: boolean }, { failed: boolean }> {
    state = { failed: false };
    static getDerivedStateFromError() { return { failed: true }; }
    render() {
        if (!this.state.failed) return this.props.children;
        return <div className="phone-app-failure" role="alert">
            {this.props.embedded ? "小窗应用加载出错，剧情仍可继续。" : "这个应用暂时打不开。可以重试，或先回到桌面。"}
            <button type="button" onClick={() => this.setState({ failed: false })}>重试</button>
            <button type="button" onClick={this.props.onHome}>{this.props.embedded ? "回到小窗桌面" : "回到桌面"}</button>
        </div>;
    }
}
